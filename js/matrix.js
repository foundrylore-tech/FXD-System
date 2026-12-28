(function (global) {
'use strict';

/* ================= 1. CONFIG ================= */
const Config = {
  STORAGE_KEY: 'wagfx_matrix_v1',
  TIMEFRAMES: ['D1', 'H4', 'H1'],
  UNIFORMITY: 4,      // |score| >= 4
  STRONG_MIN: 2,      // score >= +2 is Strong
  WEAK_MAX: -2,       // score <= -2 is Weak (in between = Neutral)
  GAP_MIN: 5,
  GAP_STRONG: 8,
  DEFAULT_THRESHOLD: 0.05,
  MAJORS: ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD'],
  PAIRS: ('EURUSD GBPUSD AUDUSD NZDUSD USDJPY USDCAD EURGBP EURJPY EURAUD EURCAD EURNZD ' +
          'GBPJPY GBPAUD GBPCAD GBPNZD AUDJPY AUDCAD AUDNZD NZDJPY NZDCAD CADJPY').split(' '),
  CHF_PAIRS: 'USDCHF EURCHF GBPCHF AUDCHF NZDCHF CADCHF CHFJPY'.split(' ')
};

/* ================= 2. MODEL (pure functions) ================= */
const Model = {
  currencies: chf => chf ? Config.MAJORS.concat('CHF') : Config.MAJORS.slice(),
  pairs: chf => chf ? Config.PAIRS.concat(Config.CHF_PAIRS) : Config.PAIRS.slice(),
  label: sym => sym.slice(0, 3) + '/' + sym.slice(3),

  tally(states, chf) {
    const out = {};
    Model.currencies(chf).forEach(c => out[c] = { score: 0, up: 0, down: 0, flat: 0 });
    Model.pairs(chf).forEach(sym => {
      const s = states[sym];
      if (s === undefined) return;
      const base = out[sym.slice(0, 3)], quote = out[sym.slice(3)];
      base.score += s;
      quote.score -= s;
      if (s === 0) { base.flat++; quote.flat++; }
      else if (s === 1) { base.up++; quote.down++; }
      else { base.down++; quote.up++; }
    });
    return out;
  },

  coverage(states, chf) {
    const pairs = Model.pairs(chf);
    return { set: pairs.filter(p => states[p] !== undefined).length, total: pairs.length };
  },

  strength: score => score >= Config.STRONG_MIN ? 'Strong'
                   : score <= Config.WEAK_MAX ? 'Weak' : 'Neutral',

  /* Returns one evaluation per pair for a timeframe */
  evaluate(allStates, tf, chf) {
    const tallies = {}, cover = {};
    Config.TIMEFRAMES.forEach(t => {
      tallies[t] = Model.tally(allStates[t], chf);
      cover[t] = Model.coverage(allStates[t], chf);
    });

    return Model.pairs(chf).map(sym => {
      const base = sym.slice(0, 3), quote = sym.slice(3);
      const b = tallies[tf][base].score, q = tallies[tf][quote].score;
      const diff = b - q, gap = Math.abs(diff);
      const cb = Model.strength(b), cq = Model.strength(q);

      let reason = '';
      if (!cover[tf].set) reason = 'No data';
      else if (cb === cq) reason = cb + ' vs ' + cq;
      else if (gap < Config.GAP_MIN) reason = 'Gap ' + gap + ' < ' + Config.GAP_MIN;

      const direction = diff > 0 ? 'LONG' : diff < 0 ? 'SHORT' : null;
      const d1Diff = tallies.D1[base].score - tallies.D1[quote].score;
      let d1Alignment = 'ANCHOR';
      if (tf !== 'D1') {
        if (!cover.D1.set) d1Alignment = 'NO_D1';
        else if (d1Diff === 0) d1Alignment = 'FLAT';
        else d1Alignment = Math.sign(d1Diff) === Math.sign(diff) ? 'ALIGNED' : 'COUNTER';
      }

      const scores = {};
      Config.TIMEFRAMES.forEach(t => {
        if (!cover[t].set) { scores[t] = null; return; }
        const x = tallies[t][base].score, y = tallies[t][quote].score;
        scores[t] = { base: x, quote: y, diff: x - y };
      });

      return {
        pair: Model.label(sym), symbol: sym, timeframe: tf, direction, gap,
        valid: !reason, reason,
        tier: reason ? null : (gap >= Config.GAP_STRONG ? 'STRONG' : 'MIN'),
        uniformity: Math.max(Math.abs(b), Math.abs(q)) >= Config.UNIFORMITY,
        d1Alignment, d1Diff,
        pairState: allStates[tf][sym] === undefined ? null : allStates[tf][sym],
        complete: cover[tf].set === cover[tf].total,
        baseClass: cb, quoteClass: cq, scores
      };
    });
  },

  shortlist(allStates, tf, chf) {
    return Model.evaluate(allStates, tf, chf)
      .filter(r => r.valid)
      .sort((a, b) => b.gap - a.gap)
      .map(({ pair, symbol, timeframe, direction, gap, tier, uniformity, d1Alignment, complete, scores }) =>
        ({ pair, symbol, timeframe, direction, gap, tier, uniformity, d1Alignment, complete, scores }));
  }
};

/* ================= 3. PARSER (bulk paste) ================= */
const Parser = {
  parse(text, threshold) {
    const clean = String(text)
      .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
      .replace(/[\u2212\u2012\u2013](?=\s?\d)/g, '-');   // TradingView uses a Unicode minus

    const ccy = 'AUD|CAD|CHF|EUR|GBP|JPY|NZD|USD';
    const fx = new RegExp('^(' + ccy + ')[\\/\\-_]?(' + ccy + ')', 'i');
    // Any ticker-like token ends the previous row, so gold/oil % never leaks into an FX pair
    const tokens = new RegExp(
      '(?<![A-Za-z])(?:(?:' + ccy + ')[\\/\\-_]?(?:' + ccy + ')(?:\\.[A-Za-z]+|[mM](?![A-Za-z]))?(?![A-Za-z])' +
      '|(?:XAU|XAG|USOIL|UKOIL|WTI|BRENT|XTI|XBR|DXY|BTC|ETH)[A-Za-z0-9]*' +
      '|[A-Z]{6}(?![A-Za-z]))', 'gi');

    // Case-insensitive matching is for FX symbols; skip ordinary six-letter words
    const hits = Array.from(clean.matchAll(tokens)).filter(m =>
      fx.test(m[0]) || /^(XAU|XAG|USOIL|UKOIL|WTI|BRENT|XTI|XBR|DXY|BTC|ETH)/i.test(m[0]) || m[0] === m[0].toUpperCase());

    const result = { states: {}, applied: [], noPercent: [], ignored: [] };
    hits.forEach((m, i) => {
      const found = m[0].match(fx);
      if (!found) { result.ignored.push(m[0].toUpperCase()); return; }
      let sym = (found[1] + found[2]).toUpperCase(), invert = 1;
      const all = Config.PAIRS.concat(Config.CHF_PAIRS);
      if (!all.includes(sym)) {
        const flipped = sym.slice(3) + sym.slice(0, 3);
        if (!all.includes(flipped)) { result.ignored.push(sym); return; }
        sym = flipped; invert = -1;
      }
      const chunk = clean.slice(m.index + m[0].length, i + 1 < hits.length ? hits[i + 1].index : clean.length);
      const pct = chunk.match(/([+-]?)\s?(\d+(?:\.\d+)?|\.\d+)\s?%/);
      if (!pct) { result.noPercent.push(sym); return; }
      const value = invert * (pct[1] === '-' ? -1 : 1) * parseFloat(pct[2]);
      const state = value !== 0 && Math.abs(value) >= threshold ? Math.sign(value) : 0;
      result.states[sym] = state;
      result.applied.push({ symbol: sym, value, state });
    });
    return result;
  }
};

/* ================= 4. STORE (localStorage) ================= */
const Store = {
  blank() {
    return {
      includeCHF: false, activeTF: 'D1',
      states: { D1: {}, H4: {}, H1: {} },
      thresholds: { D1: 0.05, H4: 0.05, H1: 0.05 },
      updatedAtByTF: { D1: null, H4: null, H1: null }
    };
  },

  /* Accepts only known keys and values; used for both load and import */
  sanitize(data) {
    if (!data || typeof data !== 'object' || !data.states) throw new Error('Not a matrix file');
    const s = Store.blank(), all = Config.PAIRS.concat(Config.CHF_PAIRS);
    s.includeCHF = data.includeCHF === true;
    if (Config.TIMEFRAMES.includes(data.activeTF)) s.activeTF = data.activeTF;
    Config.TIMEFRAMES.forEach(tf => {
      const src = data.states[tf] || {};
      all.forEach(p => { if ([1, 0, -1].includes(src[p])) s.states[tf][p] = src[p]; });
      const th = data.thresholds && data.thresholds[tf];
      if (typeof th === 'number' && th >= 0) s.thresholds[tf] = th;
      const at = data.updatedAtByTF && data.updatedAtByTF[tf];
      if (typeof at === 'string' && !isNaN(Date.parse(at))) s.updatedAtByTF[tf] = at;
    });
    return s;
  },

  /* The shared contract that sibling modules read */
  payload(state) {
    const chf = state.includeCHF, scores = {}, coverage = {}, byTF = {};
    Config.TIMEFRAMES.forEach(tf => {
      const t = Model.tally(state.states[tf], chf);
      coverage[tf] = Model.coverage(state.states[tf], chf);
      scores[tf] = coverage[tf].set
        ? Object.fromEntries(Object.entries(t).map(([c, v]) => [c, v.score])) : null;
      byTF[tf] = Model.shortlist(state.states, tf, chf);
    });
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      includeCHF: chf,
      activeTF: state.activeTF,
      currencies: Model.currencies(chf),
      scores, coverage,
      shortlist: byTF.D1,          // D1 anchor shortlist (does not change with the open tab)
      shortlistByTF: byTF,
      states: state.states,
      thresholds: state.thresholds,
      updatedAtByTF: state.updatedAtByTF
    };
  },

  load() {
    try {
      const raw = global.localStorage.getItem(Config.STORAGE_KEY);
      return raw ? Store.sanitize(JSON.parse(raw)) : Store.blank();
    } catch (e) { return Store.blank(); }
  },

  save(state) {
    const data = Store.payload(state);
    let ok = true;
    try { global.localStorage.setItem(Config.STORAGE_KEY, JSON.stringify(data)); }
    catch (e) { ok = false; }
    // Same-page modules listen to this; other tabs get the native "storage" event
    global.dispatchEvent(new CustomEvent('wagfx:matrix-updated', { detail: data }));
    return ok;
  }
};

/* ================= 5. EXPORTER ================= */
const Exporter = {
  stateName: s => s === 1 ? 'Bullish' : s === -1 ? 'Bearish' : s === 0 ? 'Flat' : '',

  csv(state) {
    const chf = state.includeCHF, TF = Config.TIMEFRAMES;
    const cell = v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
    const tallies = Object.fromEntries(TF.map(tf => [tf, Model.tally(state.states[tf], chf)]));
    const evals = Object.fromEntries(TF.map(tf => [tf, Model.evaluate(state.states, tf, chf)]));
    const has = tf => Model.coverage(state.states[tf], chf).set > 0;

    const rows = [['Exported', new Date().toISOString()], [], ['Currency'].concat(TF.map(t => t + ' Score'))];
    Model.currencies(chf).forEach(c => rows.push([c].concat(TF.map(tf => has(tf) ? tallies[tf][c].score : ''))));

    const head = ['Pair'];
    TF.forEach(tf => head.push(tf + ' Candle', tf + ' Gap', tf + ' Direction', tf + ' Result', tf + ' 4+ Leg'));
    rows.push([], head);
    Model.pairs(chf).forEach((sym, i) => {
      const row = [Model.label(sym)];
      TF.forEach(tf => {
        const r = evals[tf][i];
        row.push(Exporter.stateName(state.states[tf][sym]),
          has(tf) ? r.gap : '',
          r.valid ? r.direction : '',
          r.valid ? (r.tier === 'STRONG' ? 'Conservative Strong Bias' : 'Valid Bias (Min)') : 'Rejected: ' + r.reason,
          has(tf) ? (r.uniformity ? 'Yes' : 'No') : '');
      });
      rows.push(row);
    });
    return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  },

  download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

/* ================= 6. UI ================= */
function mount(root) {
  let state = Store.load();
  let armed = null;   // two-tap confirm for destructive buttons

  root.innerHTML = `
    <div class="row between">
      <div><h1>FX Basket Matrix</h1><div class="muted">Manual currency strength · D1 anchor · H4 · H1</div></div>
      <label><input type="checkbox" data-role="chf"> Add CHF (28 pairs)</label>
    </div>
    <div class="row between card">
      <div class="row tabs" role="tablist">
        ${Config.TIMEFRAMES.map(tf => `<button role="tab" data-tf="${tf}">${tf}</button>`).join('')}
      </div>
      <div class="muted" data-role="status"></div>
    </div>
    <div class="note" data-role="storage"></div>

    <section class="card">
      <h2>Quick Bulk Paste → <span data-role="tfname"></span></h2>
      <textarea data-role="paste" placeholder="EURUSD +0.42%&#10;GBPUSD -0.18%&#10;USDJPY 0.02%"></textarea>
      <div class="row">
        <label>Flat if |%| below <input type="number" data-role="threshold" min="0" step="0.01" inputmode="decimal"></label>
        <button class="primary" data-act="apply">Apply to <span data-role="tfname"></span></button>
      </div>
      <div class="note" data-role="pastewarn"></div>
      <div class="muted" data-role="pastemsg" aria-live="polite"></div>
    </section>

    <section class="card">
      <div class="row between">
        <h2>Pairs · <span data-role="tfname"></span></h2>
        <div class="row">
          <button data-act="clear-tf">Clear this TF</button>
          <button data-act="clear-all">Clear all</button>
        </div>
      </div>
      <div class="muted" style="margin:6px 0">Tap to cycle: ▲ Bull → ▼ Bear → ● Flat. “—” means not yet entered.</div>
      <div class="pairs" data-role="pairs"></div>
    </section>

    <section class="card">
      <h2>Scoreboard</h2>
      <div class="scroll" data-role="scores"></div>
    </section>

    <section class="card">
      <h2>Pair Matcher · <span data-role="tfname"></span></h2>
      <div class="row">
        <label><input type="checkbox" data-role="f-d1"> D1-aligned only</label>
        <label><input type="checkbox" data-role="f-uni"> 4+ leg only</label>
      </div>
      <div class="note" data-role="partial"></div>
      <div class="scroll" data-role="matches"></div>
      <details><summary data-role="rejsum"></summary><div class="scroll" data-role="rejected"></div></details>
      <div class="muted" style="margin-top:8px">
        Strong ≥ +${Config.STRONG_MIN} · Weak ≤ ${Config.WEAK_MAX} · Neutral in between.
        Valid Bias gap ≥ ${Config.GAP_MIN} · Conservative Strong gap ≥ ${Config.GAP_STRONG}. FX only; commodities excluded.
        Bias filter only, not an entry signal.
      </div>
    </section>

    <section class="card">
      <h2>Data</h2>
      <div class="row">
        <button data-act="json">Export JSON</button>
        <label class="btn">Import JSON<input type="file" accept=".json,application/json" data-role="file" hidden></label>
        <button data-act="csv">Export CSV</button>
      </div>
      <div class="muted" data-role="datamsg" aria-live="polite" style="margin-top:6px"></div>
    </section>`;

  const $ = role => root.querySelector(`[data-role="${role}"]`);
  const signed = n => (n > 0 ? '+' : '') + n;
  const scoreClass = n => n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero';
  const badge = (cls, text) => `<span class="badge ${cls}">${text}</span>`;
  const stamp = iso => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never';

  function persist() {
    $('storage').textContent = Store.save(state) ? ''
      : '⚠️ Browser storage is blocked, so this data will be lost on reload. Export JSON to keep it.';
  }

  function touch(tf) { state.updatedAtByTF[tf] = new Date().toISOString(); }

  function renderPairs() {
    const states = state.states[state.activeTF];
    $('pairs').innerHTML = Model.pairs(state.includeCHF).map(sym => {
      const s = states[sym];
      const [cls, text] = s === 1 ? ['bull', '▲ Bull'] : s === -1 ? ['bear', '▼ Bear'] : s === 0 ? ['flat', '● Flat'] : ['', '—'];
      return `<button class="pair ${cls}" data-pair="${sym}"><b>${Model.label(sym)}</b><span>${text}</span></button>`;
    }).join('');
  }

  function renderScores() {
    const chf = state.includeCHF, active = state.activeTF, max = Model.currencies(chf).length - 1;
    const tallies = {}, has = {};
    Config.TIMEFRAMES.forEach(tf => {
      tallies[tf] = Model.tally(state.states[tf], chf);
      has[tf] = Model.coverage(state.states[tf], chf).set > 0;
    });
    const order = Model.currencies(chf).sort((a, b) => tallies[active][b].score - tallies[active][a].score);

    $('scores').innerHTML = `<table><thead><tr><th>Ccy</th>
      ${Config.TIMEFRAMES.map(tf => `<th class="${tf === active ? 'on' : ''}">${tf}</th>`).join('')}
      <th>${active} ▲ / ▼ / ●</th></tr></thead><tbody>` +
      order.map(c => {
        const cells = Config.TIMEFRAMES.map(tf => {
          if (!has[tf]) return '<td class="zero">—</td>';
          const n = tallies[tf][c].score;
          const uni = Math.abs(n) >= Config.UNIFORMITY
            ? badge(n > 0 ? 'b-win' : 'b-loss', `${n > 0 ? '🟢' : '🔴'} ${Config.UNIFORMITY}-of-${max}+`) : '';
          return `<td><span class="${scoreClass(n)}">${signed(n)}</span>${uni}</td>`;
        }).join('');
        const t = tallies[active][c];
        return `<tr><td><b>${c}</b></td>${cells}<td class="muted">${t.up} / ${t.down} / ${t.flat}</td></tr>`;
      }).join('') + '</tbody></table>';
  }

  function alignLabel(r) {
    if (r.d1Alignment === 'ANCHOR') return badge('b-accent', 'D1 anchor');
    if (r.d1Alignment === 'NO_D1') return badge('b-muted', 'No D1 data');
    if (r.d1Alignment === 'FLAT') return badge('b-warn', '⚪ D1 flat');
    return r.d1Alignment === 'ALIGNED'
      ? badge('b-win', `✅ Aligned (gap ${Math.abs(r.d1Diff)})`)
      : badge('b-loss', `⚠️ Counter-D1 (gap ${Math.abs(r.d1Diff)})`);
  }

  function renderMatches() {
    const tf = state.activeTF, chf = state.includeCHF;
    const all = Model.evaluate(state.states, tf, chf);
    const onlyD1 = $('f-d1').checked, onlyUni = $('f-uni').checked;
    const valid = all.filter(r => r.valid)
      .filter(r => !onlyD1 || r.d1Alignment === 'ANCHOR' || r.d1Alignment === 'ALIGNED')
      .filter(r => !onlyUni || r.uniformity)
      .sort((a, b) => b.gap - a.gap || Number(b.uniformity) - Number(a.uniformity));

    const cov = Model.coverage(state.states[tf], chf);
    $('partial').textContent = cov.set > 0 && cov.set < cov.total
      ? `⚠️ Partial data: ${cov.set}/${cov.total} pairs entered on ${tf}. Scores and gaps can still change.` : '';

    const legs = r => `${r.symbol.slice(0, 3)} ${signed(r.scores[tf].base)} / ${r.symbol.slice(3)} ${signed(r.scores[tf].quote)}`;
    const candle = r => {
      if (r.pairState === null) return '<span class="zero">—</span>';
      if (r.pairState === 0) return '<span class="zero">● Flat</span>';
      const agrees = (r.pairState === 1) === (r.direction === 'LONG');
      return agrees ? '<span class="pos">With</span>' : '<span class="neg">Against</span>';
    };

    $('matches').innerHTML = valid.length ? `<table><thead><tr>
      <th>Pair</th><th>Bias</th><th>Gap</th><th>Grade</th><th>Legs</th><th>4+ leg</th><th>D1</th><th>Pair candle</th></tr></thead><tbody>` +
      valid.map(r => `<tr>
        <td><b>${r.pair}</b></td>
        <td class="${r.direction === 'LONG' ? 'pos' : 'neg'}">${r.direction === 'LONG' ? '🟢 Long' : '🔴 Short'}</td>
        <td><b>${r.gap}</b></td>
        <td>${r.tier === 'STRONG' ? badge('b-accent', 'Conservative Strong Bias') : badge('b-warn', 'Valid Bias (Min)')}</td>
        <td>${legs(r)}</td>
        <td>${r.uniformity ? '✅ Yes' : '❌ No'}</td>
        <td>${alignLabel(r)}</td>
        <td>${candle(r)}</td></tr>`).join('') + '</tbody></table>'
      : `<div class="muted" style="margin-top:8px">${cov.set ? 'No pair passes the current filters.' : 'Enter ' + tf + ' data to see matches.'}</div>`;

    const rejected = all.filter(r => !r.valid);
    $('rejsum').textContent = `Rejected pairs (${rejected.length})`;
    $('rejected').innerHTML = '<table><tbody>' + rejected.map(r =>
      `<tr><td>${r.pair}</td><td class="muted">${r.reason}</td></tr>`).join('') + '</tbody></table>';
  }

  function render() {
    const tf = state.activeTF;
    root.querySelectorAll('[data-tf]').forEach(b => b.setAttribute('aria-selected', b.dataset.tf === tf));
    root.querySelectorAll('[data-role="tfname"]').forEach(el => el.textContent = tf);
    $('chf').checked = state.includeCHF;
    $('threshold').value = state.thresholds[tf];
    const cov = Model.coverage(state.states[tf], state.includeCHF);
    $('status').textContent = `${tf}: ${cov.set}/${cov.total} entered · updated ${stamp(state.updatedAtByTF[tf])}`;
    $('pastewarn').textContent = tf === 'D1' ? ''
      : `⚠️ A watchlist “Chg%” column is normally the DAILY change. Paste only ${tf} % change here, or tap the pairs manually.`;
    renderPairs(); renderScores(); renderMatches();
  }

  function update() { persist(); render(); }

  function confirmTap(btn, fn) {
    if (armed === btn) { armed = null; btn.textContent = btn.dataset.label; fn(); return; }
    if (armed) armed.textContent = armed.dataset.label;
    armed = btn;
    btn.dataset.label = btn.dataset.label || btn.textContent;
    btn.textContent = 'Tap again to confirm';
    setTimeout(() => { if (armed === btn) { armed = null; btn.textContent = btn.dataset.label; } }, 3000);
  }

  const actions = {
    apply() {
      const tf = state.activeTF;
      const res = Parser.parse($('paste').value, state.thresholds[tf]);
      // CHF rows are only used when CHF is switched on
      const usable = res.applied.filter(a => state.includeCHF || !Config.CHF_PAIRS.includes(a.symbol));
      usable.forEach(a => state.states[tf][a.symbol] = a.state);
      const count = new Set(usable.map(a => a.symbol)).size;
      const parts = [`${count} pair(s) applied to ${tf}.`];
      if (res.applied.length > usable.length) parts.push('CHF rows skipped (CHF is off).');
      if (res.noPercent.length) parts.push('No % found: ' + res.noPercent.join(', ') + '.');
      if (res.ignored.length) parts.push('Ignored: ' + res.ignored.join(', ') + '.');
      $('pastemsg').textContent = parts.join(' ');
      if (count) { touch(tf); update(); }
    },
    'clear-tf'(btn) {
      confirmTap(btn, () => {
        state.states[state.activeTF] = {};
        state.updatedAtByTF[state.activeTF] = null;
        update();
      });
    },
    'clear-all'(btn) {
      confirmTap(btn, () => {
        const blank = Store.blank();
        state.states = blank.states;
        state.updatedAtByTF = blank.updatedAtByTF;
        update();
      });
    },
    json() {
      Exporter.download(`wagfx_matrix_${today()}.json`, JSON.stringify(Store.payload(state), null, 2), 'application/json');
    },
    csv() {
      Exporter.download(`wagfx_matrix_${today()}.csv`, Exporter.csv(state), 'text/csv;charset=utf-8');
    }
  };

  function today() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  root.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.tf) { state.activeTF = btn.dataset.tf; $('pastemsg').textContent = ''; update(); }
    else if (btn.dataset.pair) {
      const sym = btn.dataset.pair, set = state.states[state.activeTF];
      set[sym] = set[sym] === 1 ? -1 : set[sym] === -1 ? 0 : 1;
      touch(state.activeTF); update();
      root.querySelector(`[data-pair="${sym}"]`).focus({ preventScroll: true });
    }
    else if (btn.dataset.act) actions[btn.dataset.act](btn);
  });

  root.addEventListener('change', e => {
    const role = e.target.dataset.role;
    if (role === 'chf') { state.includeCHF = e.target.checked; update(); }
    else if (role === 'threshold') {
      const v = parseFloat(e.target.value);
      state.thresholds[state.activeTF] = v >= 0 ? v : Config.DEFAULT_THRESHOLD;
      update();
    }
    else if (role === 'f-d1' || role === 'f-uni') renderMatches();
    else if (role === 'file') {
      const file = e.target.files[0];
      if (!file) return;
      file.text().then(text => {
        state = Store.sanitize(JSON.parse(text.replace(/^\uFEFF/, '')));
        update();
        $('datamsg').textContent = 'Imported ' + file.name;
      }).catch(() => $('datamsg').textContent = 'Import failed: this is not a valid matrix JSON. Nothing was changed.');
      e.target.value = '';
    }
  });

  global.addEventListener('storage', e => {
    if (e.key === Config.STORAGE_KEY) { state = Store.load(); render(); }
  });

  persist(); render();
  return { getPayload: () => Store.payload(state), refresh: () => { state = Store.load(); render(); } };
}

/* ================= 7. PUBLIC API ================= */
global.WagFXMatrix = { Config, Model, Parser, Store, Exporter, mount };
if (!global.__WAGFX_SHELL__ && document.getElementById('wfx-matrix')) global.wagfxMatrix = mount(document.getElementById('wfx-matrix'));

})(window);

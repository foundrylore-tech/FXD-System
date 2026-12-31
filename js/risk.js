(function (global) {
'use strict';

/* ================= 1. CONFIG ================= */
const Config = {
  KEYS: {
    exposure: 'wagfx_exposure_v1',
    journal: 'wagfx_journal_v1', prefs: 'wagfx_risk_prefs_v1'
  },
  PAIRS: ('EURUSD GBPUSD AUDUSD NZDUSD USDJPY USDCAD EURGBP EURJPY EURAUD EURCAD EURNZD ' +
          'GBPJPY GBPAUD GBPCAD GBPNZD AUDJPY AUDCAD AUDNZD NZDJPY NZDCAD CADJPY').split(' '),
  CHF_PAIRS: 'USDCHF EURCHF GBPCHF AUDCHF NZDCHF CADCHF CHFJPY'.split(' '),
  CURRENCIES: ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD'],
  CONTRACT: 100000,
  // Which market rate converts each quote currency to USD, with a sanity range
  CONVERSION: {
    JPY: { pair: 'USD/JPY', invert: true,  min: 50,  max: 400 },
    CAD: { pair: 'USD/CAD', invert: true,  min: 0.9, max: 2 },
    CHF: { pair: 'USD/CHF', invert: true,  min: 0.5, max: 1.5 },
    GBP: { pair: 'GBP/USD', invert: false, min: 0.9, max: 2.2 },
    AUD: { pair: 'AUD/USD', invert: false, min: 0.4, max: 1.2 },
    NZD: { pair: 'NZD/USD', invert: false, min: 0.35, max: 1 }
  },
  TP_FLOOR: 50,
  ADR_WARN: 70,
  CAP_DEFAULT: 1.5,
  CAP_MAX: 2.0,
  STATUSES: ['Pending', 'Open', 'Positive-SL-Risk-Free']
};
const ALL_PAIRS = Config.PAIRS.concat(Config.CHF_PAIRS);

/* ================= 2. CALCULATOR (pure functions) ================= */
const Calc = {
  label: s => s.slice(0, 3) + '/' + s.slice(3),

  pipValue(symbol, rates) {
    const quote = symbol.slice(3);
    const units = Config.CONTRACT * (quote === 'JPY' ? 0.01 : 0.0001);   // in quote currency
    if (quote === 'USD') return { value: units, conv: null };
    const conv = Config.CONVERSION[quote], rate = rates[quote];
    if (!(rate > 0)) return { value: null, conv };
    return { value: conv.invert ? units / rate : units * rate, conv, rate,
             odd: rate < conv.min || rate > conv.max };
  },

  lots(balance, riskPct, slPips, pipValue) {
    if (!(balance > 0 && riskPct > 0 && slPips > 0 && pipValue > 0)) return null;
    const dollarRisk = balance * riskPct / 100;
    const exact = dollarRisk / (slPips * pipValue);
    // One micro lot per complete $1,000. Apply the ceiling before any UI or journal handoff.
    const maxMicro = Math.floor(balance / 1000);
    const micro = Math.min(maxMicro, Math.floor(exact * 100 + 1e-9));
    return { dollarRisk, exact, cap: maxMicro / 100, rounded: micro / 100, micro };
  },

  bracket(tp) {
    if (tp < 50) return null;
    if (tp < 100) return { req: 2, range: '50–99p' };
    if (tp < 200) return { req: 3, range: '100–199p' };
    if (tp < 300) return { req: 4, range: '200–299p' };
    if (tp < 400) return { req: 5, range: '300–399p' };
    return { beyond: true };
  },

  ratios(sl, tp, friction) {
    if (!(sl > 0 && tp > 0 && friction >= 0)) return null;
    const net = (tp - friction) / (sl + friction);
    return { nominal: tp / sl, net, breakeven: net > 0 ? 100 / (1 + net) : null };
  },

  adr(adr, traveled, tp) {
    if (!(adr > 0 && traveled >= 0 && tp > 0)) return null;
    const remaining = Math.max(0, adr - traveled);
    return { remaining, pct: remaining > 0 ? tp / remaining * 100 : Infinity };
  },

  legs(symbol, direction) {
    const long = direction === 'LONG';
    return [
      { ccy: symbol.slice(0, 3), side: long ? 'long' : 'short' },
      { ccy: symbol.slice(3), side: long ? 'short' : 'long' }
    ];
  },

  /* Long and short themes are kept separate: no netting */
  exposure(trades) {
    const out = {};
    Config.CURRENCIES.concat('CHF').forEach(c => out[c] = { long: 0, short: 0 });
    trades.filter(t => t.status !== 'Positive-SL-Risk-Free').forEach(t =>
      Calc.legs(t.symbol, t.direction).forEach(l => out[l.ccy][l.side] += t.riskPct));
    return out;
  }
};

/* ================= 3. CLOCK (Philippine time, UTC+8) ================= */
const Clock = {
  /* 5 PM New York = 5 AM PH during US daylight time, 6 AM PH otherwise */
  rolloverHour(now) {
    try {
      const ny = Number(new Intl.DateTimeFormat('en-US',
        { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now));
      return (now.getUTCHours() - ny + 24) % 24 === 4 ? 5 : 6;
    } catch (e) { return 6; }
  },

  state(now) {
    const ph = new Date(now.getTime() + 8 * 3600e3);
    const day = ph.getUTCDay(), h = ph.getUTCHours();
    const pad = n => String(n).padStart(2, '0');
    const roll = Clock.rolloverHour(now);
    const end = roll + 1;                        // 6 AM (US summer) or 7 AM (US winter)
    return {
      time: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day] + ' ' +
            pad(h) + ':' + pad(ph.getUTCMinutes()) + ':' + pad(ph.getUTCSeconds()) + ' PHT',
      rollHour: roll, endHour: end,
      spreadSpike: h >= 5 && h < end,
      tripleSwap: day === 3 || (day === 4 && h < end)   // NY Wednesday rollover lands Thursday PH
    };
  }
};

/* ================= 4. STORE ================= */
const Store = {
  read(key) {
    try {
      const raw = global.localStorage.getItem(key);
      return { ok: true, data: raw === null ? null : JSON.parse(raw) };
    } catch (e) { return { ok: false, data: null }; }
  },

  write(key, data) {
    try { global.localStorage.setItem(key, JSON.stringify(data)); return true; }
    catch (e) { return false; }
  },

  trades() {
    const r = Store.read(Config.KEYS.exposure);
    const valid = t => t && ALL_PAIRS.includes(t.symbol) && ['LONG', 'SHORT'].includes(t.direction) &&
                       Number.isFinite(t.riskPct) && t.riskPct > 0 && Config.STATUSES.includes(t.status);
    const readable = r.ok && (r.data === null || (Array.isArray(r.data) && r.data.every(valid)));
    return {
      readable,
      list: readable && r.data ? r.data.filter(valid).map(t => Object.assign({}, t, { id: String(t.id).replace(/[^\w-]/g, '') })) : []
    };
  },

  saveTrades(list) {
    const ok = Store.write(Config.KEYS.exposure, list);
    global.dispatchEvent(new CustomEvent('wagfx:exposure-updated', { detail: list }));
    return ok;
  },

  /* Appends only; never overwrites a journal it cannot understand */
  pushJournal(entry) {
    const r = Store.read(Config.KEYS.journal);
    if (!r.ok) return false;
    let data = r.data === null ? [] : r.data;
    if (Array.isArray(data)) data.push(entry);
    else if (data && Array.isArray(data.entries)) data.entries.push(entry);
    else return false;
    const ok = Store.write(Config.KEYS.journal, data);
    if (ok) global.dispatchEvent(new CustomEvent('wagfx:journal-updated', { detail: entry }));
    return ok;
  },

  matrix() {
    try {
      const {gap, current} = global.FXD.load();
      const data = current && global.FXD.evaluate(current, gap);
      return {shortlist: data?.shortlist || [], stamp: data?.stamp,
        info: current && {at: current.at, feed: current.feed, format: current.format, gap}};
    } catch {
      return {shortlist: [], error: true};
    }
  }
};

/* ================= 5. UI ================= */
function mount(root) {
  const DEFAULTS = {
    balance: '', riskPct: '1.0', symbol: 'EURUSD', direction: 'LONG', orderType: 'LIMIT',
    sl: '', tp: '', friction: '2.0', adr: '', traveled: '',
    cap: Config.CAP_DEFAULT, rates: {}, rateAt: {}, loggedId: null
  };
  const saved = Store.read(Config.KEYS.prefs).data;
  const prefs = Object.assign({}, DEFAULTS, saved || {});
  delete prefs.includeCHF;
  prefs.rates = Object.assign({}, prefs.rates);
  prefs.rateAt = Object.assign({}, prefs.rateAt);
  if (!ALL_PAIRS.includes(prefs.symbol)) prefs.symbol = 'EURUSD';
  // ADR and pips traveled belong to one day; never carry them over
  if (prefs.marketDay !== phDay()) { prefs.adr = ''; prefs.traveled = ''; }

  let matrix = Store.matrix();
  let store = Store.trades();
  let clock = Clock.state(new Date());
  let journaled = '';
  let current = null;       // last evaluation
  let armed = null;
  let failArmed = null;     // FAIL action waiting for a second tap

  const field = (k, label, extra = '') =>
    `<label class="field">${label}<input data-k="${k}" type="number" inputmode="decimal" min="0" step="any" ${extra}></label>`;

  root.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <h1>Risk Guard</h1>
      <b data-role="time"></b>
    </div>
    <div data-role="clock"></div>

    <section class="card">
      <h2>FXD shortlist</h2>
      <select data-role="pick" aria-label="Shortlisted pairs"></select>
      <div class="muted" data-role="pickinfo" style="margin-top:6px"></div>
    </section>

    <div data-role="plan" class="alert" hidden></div>
    <section class="card">
      <h2>Trade setup</h2>
      <div class="grid">
        ${field('balance', 'Account balance ($)', 'placeholder="e.g. 1000"')}
        ${field('riskPct', 'Risk per trade (%)')}
        <label class="field">Pair<select data-k="symbol"></select></label>
        <label class="field">Order type<select data-k="orderType">
          <option value="LIMIT"></option><option value="MANUAL">Manual Re-Entry</option></select></label>
      </div>
      <div class="row seg" style="margin-top:10px">
        <button class="long" data-dir="LONG">▲ Long</button>
        <button class="short" data-dir="SHORT">▼ Short</button>
      </div>
      <div class="grid" style="margin-top:10px">
        ${field('sl', 'Structural SL (pips)')}
        ${field('tp', 'Structural TP (pips)')}
        ${field('friction', 'Friction: spread + slippage (pips)')}
        ${field('adr', '10-day ADR (pips)')}
        ${field('traveled', 'Pips traveled today')}
        <label class="field" data-role="ratebox"><span data-role="ratelabel"></span>
          <input data-role="rate" type="number" inputmode="decimal" min="0" step="any"></label>
      </div>
      <div class="muted" data-role="pipinfo" style="margin-top:8px"></div>
    </section>

    <section class="card">
      <h2>Position size</h2>
      <div class="muted">Includes spread and slippage. Maximum 0.01 lot per full $1,000 of balance.</div>
      <div class="stats" data-role="stats"></div>
    </section>

    <section class="card">
      <h2>Rule gates</h2>
      <div data-role="gates" aria-live="polite"></div>
      <div class="row" style="margin-top:12px">
        <button class="primary" data-act="journal">Send Trade to Journal</button>
        <button data-act="add">Add to Exposure</button>
      </div>
      <div class="muted" data-role="msg" style="margin-top:6px" aria-live="polite"></div>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between">
        <h2>Currency exposure</h2>
        <label class="row muted">Cap % per currency
          <input data-role="cap" type="number" inputmode="decimal" min="0.1" max="${Config.CAP_MAX}" step="0.1" style="width:80px"></label>
      </div>
      <div data-role="capalert"></div>
      <div data-role="bars"></div>
      <div class="muted" style="margin-top:6px">Solid = logged trades · striped = this setup · white line = cap. Long and short are not netted.</div>
    </section>

    <section class="card">
      <h2>Active and pending trades</h2>
      <div class="muted" data-role="tracked"></div>
      <div data-role="trades"></div>
    </section>`;

  const $ = r => root.querySelector(`[data-role="${r}"]`);
  const input = k => root.querySelector(`[data-k="${k}"]`);
  const num = v => v === '' || v === null || v === undefined ? NaN : Number(v);
  const fmt = (n, d = 2) => Number.isFinite(n) ? n.toFixed(d) : '—';
  const pct = n => +n.toFixed(2) + '%';

  function phDay() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }

  function savePrefs() { prefs.marketDay = phDay(); Store.write(Config.KEYS.prefs, prefs); }

  function fillForm() {
    // Keep a saved CHF setup legible until the user chooses an FXD pair.
    const list = Config.PAIRS.includes(prefs.symbol) ? Config.PAIRS : [...Config.PAIRS, prefs.symbol];
    input('symbol').innerHTML = list.map(s => `<option value="${s}">${Calc.label(s)}</option>`).join('');
    root.querySelectorAll('[data-k]').forEach(el => {
      el.value = prefs[el.dataset.k];
    });
    $('cap').value = prefs.cap;
    fillRate();
  }

  function fillRate() {
    const quote = prefs.symbol.slice(3), conv = Config.CONVERSION[quote];
    $('ratebox').style.display = conv ? '' : 'none';
    if (!conv) return;
    $('ratelabel').textContent = `Current ${conv.pair} rate`;
    $('rate').value = prefs.rates[quote] || '';
  }

  function fillPick() {
    const {shortlist, info, error} = matrix;
    $('pick').hidden = !shortlist.length;
    $('pick').innerHTML = '<option value="">Choose a pair…</option>' + shortlist.map(x =>
      `<option value="${x.symbol}">${Calc.label(x.symbol)} · ${x.direction === 'LONG' ? 'Long' : 'Short'} · gap ${x.gap}</option>`
    ).join('');
    $('pickinfo').textContent = error ? 'Invalid FXD storage. Check your backup.' : !info ?
      'Save a snapshot in FXD Bias first.' :
      `${shortlist.length ? '' : 'No qualifying pairs · '}${info.at.replace('T',' ')} PH · ${info.feed} · gap ≥ ${info.gap}`;
  }

  function matrixContext() {
    const FINAL = matrix.shortlist.find(x => x.symbol === prefs.symbol) || null;
    return {FINAL, snapshot: matrix.info};
  }

  // Rebuild from the source snapshot before allowing a planned pending ticket.
  function checkedPlan(p) {
    try {
      const {current, gap} = global.FXD.load();
      if (!current || p.at !== current.at || p.feed !== current.feed || p.threshold !== gap ||
          p.symbol !== prefs.symbol || p.direction !== prefs.direction || prefs.orderType !== 'LIMIT') return null;
      const fresh = global.FXDPlanner.plan(current, gap, p.symbol, p.prices);
      if (fresh.reason || fresh.direction !== p.direction || fresh.gap !== p.gap ||
          fresh.sl !== +prefs.sl || fresh.tp !== +prefs.tp ||
          fresh.entry !== p.entry || fresh.stop !== p.stop || fresh.target !== p.target ||
          Date.now()-fresh.stamp >= 3600000) return null;
      return fresh;
    } catch { return null; }
  }

  function applyPlan(p) {
    matrix = Store.matrix();
    if (!matrix.info || matrix.info.at !== p.at || matrix.info.feed !== p.feed ||
        !matrix.shortlist.some(r=>r.symbol===p.symbol && r.direction===p.direction)) return false;
    Object.assign(prefs,{symbol:p.symbol,direction:p.direction,orderType:'LIMIT',sl:String(p.sl),
      tp:String(p.tp),adr:'',traveled:'',loggedId:null,plan:p});
    fillForm(); savePrefs(); renderResults();
    say('Review balance, costs, ADR and existing exposure before tracking.');
    return true;
  }

  /* ---------- evaluation ---------- */
  function evaluate() {
    const v = {
      balance: num(prefs.balance), riskPct: num(prefs.riskPct), sl: num(prefs.sl), tp: num(prefs.tp),
      friction: num(prefs.friction), adr: num(prefs.adr), traveled: num(prefs.traveled)
    };
    const pip = Calc.pipValue(prefs.symbol, prefs.rates);
    const plan = prefs.plan && checkedPlan(prefs.plan);
    const sizeStop = v.sl > 0 && v.friction >= 0 ? v.sl + v.friction : NaN;
    const lot = [v.balance,v.riskPct,sizeStop,pip.value].every(Number.isFinite)
      ? Calc.lots(v.balance, v.riskPct, sizeStop, pip.value) : null;
    const rr = Calc.ratios(v.sl, v.tp, v.friction);
    const adr = Calc.adr(v.adr, v.traveled, v.tp);
    const gates = [];
    const gate = (id, status, title, text) => gates.push({ id, status, title, text });

    if (prefs.plan) {
      if (!plan) gate('plan','FAIL','Planner','Plan expired or bias changed. Refresh in Trade Planner.');
      if (!(v.friction >= 0 && v.friction < v.tp)) gate('cost','FAIL','Costs','Check friction against target distance.');
      if (store.list.some(t=>t.id!==prefs.loggedId && t.symbol===prefs.symbol && t.status==='Pending'))
        gate('duplicate','FAIL','Pending order','Review the existing pending ticket for this pair.');
    }

    // 1. Risk %
    if (!(v.riskPct > 0)) gate('risk', 'WAIT', 'Risk per trade', 'Enter a risk % above 0.');
    else if (v.riskPct > 2) gate('risk', 'FAIL', 'Risk per trade', `${pct(v.riskPct)} is above 2.0%. Reduce size.`);
    else if (v.riskPct > 1) gate('risk', 'WARN', 'Risk per trade', `${pct(v.riskPct)} is above the 1.0% default.`);
    else gate('risk', 'PASS', 'Risk per trade', pct(v.riskPct));

    // 2. Lot size
    if (!lot) gate('lot', 'WAIT', 'Lot size', pip.value === null ? `Enter the ${pip.conv.pair} rate.` : 'Enter balance, risk %, SL and non-negative friction.');
    else if (lot.rounded < 0.01) {
      gate('lot', 'FAIL', 'Lot size', lot.cap === 0 ? 'Below $1,000 the balance cap allows no micro lot.' : 'Risk budget allows less than 0.01 lot. Skip this setup.');
    } else if (pip.odd) gate('lot', 'WARN', 'Lot size', `Check the ${pip.conv.pair} rate: ${pip.rate} looks unusual.`);
    else if (pip.conv && Date.now() - prefs.rateAt[prefs.symbol.slice(3)] > 24 * 3600e3)
      gate('lot', 'WARN', 'Lot size', `The ${pip.conv.pair} rate is over 24h old. Re-enter it.`);
    else gate('lot', 'PASS', 'Lot size', `${lot.rounded.toFixed(2)} lots`);

    // 3. TP floor
    if (!(v.tp > 0)) gate('floor', 'WAIT', '50-pip TP floor', 'Enter the TP.');
    else if (v.tp < Config.TP_FLOOR) gate('floor', 'FAIL', '50-pip TP floor', `TP ${v.tp}p is below 50 pips. Do not take this trade.`);
    else gate('floor', 'PASS', '50-pip TP floor', `TP ${v.tp}p`);

    // 4. R:R bracket
    const br = v.tp > 0 ? Calc.bracket(v.tp) : null;
    if (!rr) gate('rr', 'WAIT', 'R:R bracket', 'Enter SL, TP and friction.');
    else if (!br) gate('rr', 'FAIL', 'R:R bracket', 'No bracket below 50 pips.');
    else if (br.beyond)
      gate('rr', 'WARN', 'R:R bracket', 'No verified bracket at 400 pips or more. Review manually.');
    else if (rr.nominal + 1e-9 < br.req)
      gate('rr', 'FAIL', 'R:R bracket', `${br.range} needs at least 1:${br.req}; this is 1:${fmt(rr.nominal)}. SL must be ${+(Math.floor(v.tp / br.req * 10) / 10)}p or less, only if structure allows.`);
    else gate('rr', 'PASS', 'R:R bracket', `1:${fmt(rr.nominal)} meets 1:${br.req} for ${br.range}.`);

    // 5. ADR
    if (!adr) gate('adr', 'WAIT', 'ADR feasibility', 'Enter ADR, pips traveled and TP.');
    else {
      const usage = adr.remaining > 0 ? `TP needs ${fmt(adr.pct, 0)}% of the ${fmt(adr.remaining, 0)}p remaining.` : 'No ADR remaining.';
      if (adr.pct > Config.ADR_WARN)
        gate('adr', 'WARN', 'Intraday ADR', `${usage} Review the multi-day horizon and overnight costs or skip.`);
      else gate('adr', 'PASS', 'ADR feasibility', usage);
    }

    // 6. Correlation
    const cap = prefs.cap;
    const logged = store.list.some(t => t.id === prefs.loggedId);
    const base = Calc.exposure(store.list);
    const legs = Calc.legs(prefs.symbol, prefs.direction);
    const add = !logged && v.riskPct > 0 ? v.riskPct : 0;
    const over = legs.filter(l => base[l.ccy][l.side] + add > cap + 1e-9);
    const fits = Math.max(0, cap - Math.max(...legs.map(l => base[l.ccy][l.side])));
    if (!store.readable) gate('corr', 'FAIL', 'Currency exposure', 'Saved exposure list is unreadable, so the cap cannot be checked.');
    else if (!(v.riskPct > 0)) gate('corr', 'WAIT', 'Currency exposure', 'Enter a risk %.');
    else if (over.length) gate('corr', 'FAIL', 'Currency exposure',
      over.map(l => `${l.side === 'long' ? 'Long' : 'Short'} ${l.ccy} ${pct(base[l.ccy][l.side] + add)}`).join(', ') +
      ` exceeds the ${pct(cap)} cap. Cancel overlapping pending orders or split risk 0.5% + 0.5%. ` +
      (logged ? '' : `Room for this trade: ${pct(fits)}.`));
    else gate('corr', 'PASS', 'Currency exposure', logged ? 'Within cap (this setup is already logged).' : 'Within cap.');

    // Count each pending/open ticket once, separately from per-currency exposure.
    const planned = store.list.reduce((n, t) => n + (t.status === 'Positive-SL-Risk-Free' ? 0 : t.riskPct), add);
    if (store.readable && v.riskPct > 0)
      gate('aggregate', planned > 2 + 1e-9 ? (prefs.plan ? 'FAIL' : 'WARN') : 'PASS', 'Combined planned exposure',
        pct(planned) + ' including pending orders and this setup. Reference budget 2%.');

    const ctx = matrixContext();
    const hit = ctx.FINAL;
    if (!matrix.info) gate('fxd', 'WAIT', 'FXD FINAL', 'Save a complete snapshot first.');
    else if (!hit) gate('fxd', 'FAIL', 'FXD FINAL', 'Pair is absent from the saved FINAL list.');
    else if (hit.direction !== prefs.direction)
      gate('fxd', 'FAIL', 'FXD FINAL', 'Opposite direction to the saved FINAL bias.');
    else if (Date.now() - matrix.stamp >= 3600000)
      gate('fxd', 'WARN', 'FXD FINAL', 'Snapshot is at least one hour old. Recheck the bias.');
    else gate('fxd', 'PASS', 'FXD FINAL', `Matches the saved direction, gap ${hit.gap}.`);

    // 8. Rollover
    if (clock.spreadSpike) gate('time', 'WARN', 'Rollover window', 'Spread spike window. Avoid new entries.');

    const has = s => gates.some(g => g.status === s);
    const verdict = has('FAIL') ? 'FAIL' : has('WAIT') ? 'INCOMPLETE' : has('WARN') ? 'CAUTION' : 'PASS';
    return { v, pip, lot, rr, adr, gates, verdict, base, legs, add, logged, ctx, plan };
  }

  /* ---------- rendering ---------- */
  const tone = { PASS: 'c-win', WARN: 'c-warn', FAIL: 'c-loss', WAIT: 'c-muted', CAUTION: 'c-warn', INCOMPLETE: 'c-muted' };

  function renderClock() {
    $('time').textContent = clock.time;
    const sig = `${clock.spreadSpike}${clock.tripleSwap}${clock.rollHour}`;
    if ($('clock').dataset.sig === sig) return false;
    $('clock').dataset.sig = sig;
    const h = n => `${n}:00 AM`;
    $('clock').innerHTML =
      (clock.spreadSpike
        ? `<div class="alert c-loss" role="alert">⚠️ ROLLOVER SPREAD SPIKE (5:00–${h(clock.endHour)} PHT). Spreads widen and can trigger stops or pending orders.</div>`
        : `<div class="muted" style="margin-top:6px">Rollover now at ${h(clock.rollHour)} PHT · avoid 5:00–${h(clock.endHour)}.</div>`) +
      (clock.tripleSwap
        ? `<div class="alert c-warn">Triple swap: Wednesday (New York) rollover, Thursday ${h(clock.rollHour)} PHT. Check the swap before holding.</div>`
        : `<div class="muted">Triple swap usually applies Thursday ${h(clock.rollHour)} PHT (NY Wednesday). Pair and holiday schedules vary by broker.</div>`);
    return true;
  }

  function renderResults() {
    const e = current = evaluate();
    const { v, pip, lot, rr, adr } = e;

    // Show the shortlisted pair in use. Blank once pair or side no longer matches.
    $('pick').value = matrix.shortlist.some(x => x.symbol === prefs.symbol && x.direction === prefs.direction)
      ? prefs.symbol : '';

    $('plan').hidden = !prefs.plan;
    $('plan').textContent = e.plan ? e.plan.symbol+' · Entry '+e.plan.entry+' · SL '+e.plan.stop+' · TP '+e.plan.target+
      ' · Size includes friction and a 0.01 lot cap per full $1,000. Editing pair, side, order or distances switches to manual.' :
      'Plan expired or changed. Return to Trade Planner for a fresh plan.';
    input('orderType').options[0].textContent = prefs.direction === 'LONG' ? 'Buy Limit' : 'Sell Limit';
    root.querySelectorAll('[data-dir]').forEach(b => b.setAttribute('aria-pressed', b.dataset.dir === prefs.direction));
    $('pipinfo').textContent = pip.value === null
      ? `Pip value needs the ${pip.conv.pair} rate.`
      : `Pip value: $${fmt(pip.value)} per standard lot (100,000 units), USD account.`;

    const stat = (label, value) => `<div class="stat"><small>${label}</small><b>${value}</b></div>`;
    $('stats').innerHTML = [
      stat('Lots to trade (capped)', lot ? lot.rounded.toFixed(2) : '—'),
      stat('Micro lots (0.01)', lot ? lot.micro : '—'),
      stat('Balance cap (lots)', lot ? lot.cap.toFixed(2) : '—'),
      stat('Requested risk budget', lot ? '$' + fmt(lot.dollarRisk) : '—'),
      stat('Loss if SL hit, with friction', lot && v.friction >= 0 ? '$' + fmt(lot.rounded * (v.sl + v.friction) * pip.value) : '—'),
      stat('Nominal R:R', rr ? '1:' + fmt(rr.nominal) : '—'),
      stat('Net R:R after friction', rr ? '1:' + fmt(rr.net) : '—'),
      stat('Net breakeven win rate', rr && rr.breakeven !== null ? fmt(rr.breakeven, 1) + '%' : '—'),
      stat('Remaining ADR', adr ? fmt(adr.remaining, 0) + 'p' : '—'),
      stat('TP % of remaining ADR', adr ? (Number.isFinite(adr.pct) ? fmt(adr.pct, 0) + '%' : 'Exhausted') : '—')
    ].join('');

    const headline = { PASS: '✅ ALL GATES PASS', CAUTION: '⚠️ CAUTION — review warnings', FAIL: '⛔ FAIL — do not enter', INCOMPLETE: '… Incomplete inputs' };
    $('gates').innerHTML = `<div class="verdict ${tone[e.verdict]}">${headline[e.verdict]}</div>` +
      e.gates.map(g => `<div class="gate"><span class="badge ${tone[g.status]}">${g.status}</span>
        <div><b>${g.title}</b><div class="muted">${g.text}</div></div></div>`).join('');

    root.querySelector('[data-act=journal]').disabled = !lot || !rr || lot.rounded < 0.01 || (prefs.plan && (!e.plan || e.verdict === 'FAIL')) || journaled === signature();
    root.querySelector('[data-act=add]').disabled = !(v.riskPct > 0) || e.logged || !store.readable || blocked(e);
    renderExposure(e);
  }

  function renderExposure(e) {
    const cap = prefs.cap, list = Config.CURRENCIES.slice();
    if (prefs.symbol.includes('CHF') || e.base.CHF.long || e.base.CHF.short) list.push('CHF');
    const added = (c, side) => e.legs.some(l => l.ccy === c && l.side === side) ? e.add : 0;
    const scale = Math.max(cap * 1.5, ...list.flatMap(c => ['long', 'short'].map(s => e.base[c][s] + added(c, s))));
    const breaches = [];

    $('bars').innerHTML = list.map(c => `<div class="ccy"><b>${c}</b><div>` + ['long', 'short'].map(side => {
      const have = e.base[c][side], extra = added(c, side), total = have + extra;
      const over = total > cap + 1e-9;
      if (over) breaches.push(`${side === 'long' ? 'Long' : 'Short'} ${c} ${pct(total)}`);
      return `<div class="bar ${over ? 'breach' : ''}"><span class="muted">${side === 'long' ? 'Long' : 'Short'}</span>
        <div class="track"><div class="fill" style="width:${have / scale * 100}%"></div>
        <div class="fill new" style="width:${extra / scale * 100}%"></div>
        <div class="capline" style="left:${cap / scale * 100}%"></div></div>
        <span class="${over ? 'c-loss' : ''}">${pct(total)}</span></div>`;
    }).join('') + '</div></div>').join('');

    $('capalert').innerHTML = breaches.length
      ? `<div class="alert c-loss" role="alert">⛔ Cap ${pct(cap)} breached: ${breaches.join(', ')}. Cancel overlapping pending orders or split risk 0.5% + 0.5%.</div>` : '';
  }

  function renderTrades() {
    const pending = store.list.filter(t => t.status === 'Pending');
    const open = store.list.filter(t => t.status === 'Open');
    const total = [...pending, ...open].reduce((sum, t) => sum + t.riskPct, 0);
    $('tracked').textContent = store.readable
      ? `${pending.length} pending · ${open.length} open at risk · ${pct(total)} reserved on this device` : '';
    if (!store.readable) {
      $('trades').innerHTML = '<div class="alert c-loss">Cannot read wagfx_exposure_v1. It was left untouched.</div>';
      return;
    }
    $('trades').innerHTML = store.list.length ? store.list.map(t => `
      <div class="trade ${t.status === 'Positive-SL-Risk-Free' ? 'free' : ''}">
        <div><b>${Calc.label(t.symbol)}</b>
          <span class="${t.direction === 'LONG' ? 'c-win' : 'c-loss'}">${t.direction === 'LONG' ? 'Long' : 'Short'}</span>
          <div class="muted">${pct(t.riskPct)} risk</div></div>
        <select data-status="${t.id}" aria-label="Status of ${Calc.label(t.symbol)}">
          ${Config.STATUSES.map(s => `<option value="${s}" ${s === t.status ? 'selected' : ''}>${s === 'Positive-SL-Risk-Free' ? 'Positive SL / Risk-Free' : s}</option>`).join('')}
        </select>
        <button data-remove="${t.id}" aria-label="Remove ${Calc.label(t.symbol)}">✕</button>
      </div>`).join('')
      : '<div class="muted">No trades logged. Add your open and pending trades so the cap is accurate.</div>';
  }

  /* ---------- actions ---------- */
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const signature = () => JSON.stringify([prefs.symbol, prefs.direction, prefs.orderType, prefs.balance,
    prefs.riskPct, prefs.sl, prefs.tp, prefs.friction, prefs.adr, prefs.traveled, prefs.rates[prefs.symbol.slice(3)],prefs.plan]);
  const say = text => { failArmed = null; $('msg').textContent = text; };

  function blocked(e) {
    return !!prefs.plan && (!e.plan || ['INCOMPLETE','FAIL'].includes(e.verdict));
  }

  /* FAIL stops a setup. Manual mode still lets a second tap record a ticket
     that is already at the broker, so exposure and journal stay accurate. */
  function passesFail(act, e) {
    if (e.verdict !== 'FAIL') return true;
    if (prefs.plan) return false;
    const key = act + signature();
    if (failArmed === key) return true;
    say('FAIL: do not enter this trade. Tap again only to record one already placed at your broker.');
    failArmed = key;
    return false;
  }

  function addTrade() {
    store = Store.trades();
    matrix = Store.matrix();
    const e = evaluate();
    if (!store.readable || !(num(prefs.riskPct) > 0) || e.logged || blocked(e)) {
      renderResults(); say('Review the current risk gates.'); return;
    }
    if (!passesFail('add', e)) return;
    const trade = {
      ...(e.plan ? {plan:e.plan,lots:e.lot.rounded} : {}),
      id: newId(), symbol: prefs.symbol, pair: Calc.label(prefs.symbol), direction: prefs.direction,
      riskPct: num(prefs.riskPct), status: prefs.orderType === 'LIMIT' ? 'Pending' : 'Open',
      orderType: prefs.orderType, createdAt: new Date().toISOString()
    };
    store.list.push(trade);
    if (!Store.saveTrades(store.list)) { say('Could not save: browser storage is blocked or full.'); return; }
    prefs.loggedId = trade.id;
    savePrefs(); renderTrades(); renderResults();
    say(`Added to exposure as ${trade.status}.`);
  }

  function sendJournal() {
    clock = Clock.state(new Date());
    const e = evaluate();
    if (!e.lot || !e.rr || e.lot.rounded < 0.01 || (prefs.plan && !e.plan)) return;
    if (!passesFail('journal', e)) return;
    const quote = prefs.symbol.slice(3);
    const ok = Store.pushJournal({
      v: 1, id: newId(), createdAt: new Date().toISOString(), createdAtPHT: clock.time,
      symbol: prefs.symbol, pair: Calc.label(prefs.symbol), direction: prefs.direction, orderType: prefs.orderType,
      balance: e.v.balance, riskPct: e.v.riskPct, dollarRisk: e.lot.rounded * (e.v.sl + e.v.friction) * e.pip.value,
      slPips: e.v.sl, tpPips: e.v.tp, frictionPips: e.v.friction,
      pipValue: e.pip.value, conversionRate: prefs.rates[quote] || null,
      lotsExact: e.lot.exact, lots: e.lot.rounded,
      nominalRR: e.rr.nominal, netRR: e.rr.net, breakevenWinRate: e.rr.breakeven,
      adrPips: e.adr ? e.v.adr : null, traveledPips: e.adr ? e.v.traveled : null,
      pctRemainingADR: e.adr && Number.isFinite(e.adr.pct) ? e.adr.pct : null,
      verdict: e.verdict, gates: e.gates.map(g => ({ id: g.id, status: g.status, note: g.text })),
      ...(e.plan ? {plan:e.plan, entry:+e.plan.entry, sl:+e.plan.stop, tp:+e.plan.target,
        mode:'Demo Forward Test', notes:'FXD plan · '+e.plan.at.replace('T',' ')+' PH · Confirm actual fill before recording results.'} : {}),
      matrix: e.ctx
    });
    if (ok) journaled = signature();
    renderResults();
    say(ok ? `Sent to journal (verdict: ${e.verdict}).`
           : 'Not saved: storage is blocked, or wagfx_journal_v1 has an unknown format.');
  }

  function onEdit(e) {
    const el = e.target;
    if (el.dataset.role === 'rate') {
      const quote = prefs.symbol.slice(3);
      prefs.rates[quote] = Number(el.value) || null;
      prefs.rateAt[quote] = Date.now();
    } else if (el.dataset.k) {
      const k = el.dataset.k;
      if (['symbol','orderType','sl','tp'].includes(k)) { delete prefs.plan; prefs.loggedId=null; }
      prefs[k] = el.value;
      if (k === 'symbol') {
        prefs.sl = prefs.tp = prefs.adr = prefs.traveled = '';
        fillForm();
      }
      if (k === 'symbol' || k === 'riskPct') prefs.loggedId = null;
    } else return;
    say(''); savePrefs(); renderResults();
  }

  root.addEventListener('input', onEdit);

  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.role === 'pick' && el.value) {
      pickFXD(el.value);
    } else if (el.dataset.role === 'cap') {
      const c = Number(el.value);
      prefs.cap = c > 0 ? Math.min(c, Config.CAP_MAX) : Config.CAP_DEFAULT;
      el.value = prefs.cap; savePrefs(); renderResults();
    } else if (el.dataset.status) {
      store = Store.trades();
      const t = store.list.find(x => x.id === el.dataset.status);
      if (store.readable && t) { t.status = el.value; Store.saveTrades(store.list); }
      renderTrades(); renderResults();
    }
  });

  root.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.dir) { if (prefs.direction !== btn.dataset.dir) delete prefs.plan; prefs.direction = btn.dataset.dir; prefs.loggedId = null; say(''); savePrefs(); renderResults(); }
    else if (btn.dataset.act === 'add') addTrade();
    else if (btn.dataset.act === 'journal') sendJournal();
    else if (btn.dataset.remove) {
      if (armed !== btn.dataset.remove) {       // two taps to delete
        armed = btn.dataset.remove; btn.textContent = 'Remove?';
        setTimeout(() => { if (armed === btn.dataset.remove) { armed = null; btn.textContent = '✕'; } }, 3000);
        return;
      }
      armed = null;
      store = Store.trades();
      if (!store.readable) { renderTrades(); return; }
      store.list = store.list.filter(t => t.id !== btn.dataset.remove);
      Store.saveTrades(store.list);
      renderTrades(); renderResults();
    }
  });

  function refresh() {
    matrix = Store.matrix(); store = Store.trades();
    fillPick(); renderTrades(); renderResults();
  }

  global.addEventListener('storage', refresh);
  global.addEventListener('wagfx:matrix-updated', refresh);

  let previousHour = Math.floor(Date.now() / 3600000);
  const tick = () => {
    clock = Clock.state(new Date());
    const hour = Math.floor(Date.now() / 3600000);
    if (renderClock() || previousHour !== hour) renderResults();
    previousHour = hour;
  };
  function pickFXD(symbol) {
    const row = matrix.shortlist.find(x => x.symbol === symbol);
    if (!row) return;
    delete prefs.plan;
    prefs.symbol = row.symbol;
    prefs.direction = row.direction;
    prefs.loggedId = null;
    prefs.sl = prefs.tp = prefs.adr = prefs.traveled = '';
    say(''); fillForm(); savePrefs(); renderResults();
  }

  fillForm(); fillPick(); renderTrades(); renderClock(); renderResults();
  const timer = setInterval(tick, 1000);
  return { refresh, pickFXD, applyPlan, destroy: () => clearInterval(timer), evaluate: () => current };
}

/* ================= 6. PUBLIC API ================= */
global.WagFXRisk = { Config, Calc, Clock, Store, mount };
if (!global.__WAGFX_SHELL__ && document.getElementById('wfx-risk')) global.wagfxRisk = mount(document.getElementById('wfx-risk'));

})(window);

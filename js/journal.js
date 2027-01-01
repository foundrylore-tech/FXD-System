(function (global) {
'use strict';

/* ================= 1. CONFIG ================= */
const Config = {
  KEYS: { journal: 'wagfx_journal_v1', checklists: 'wagfx_checklists_v1', settings: 'wagfx_journal_settings_v1' },
  MODES: ['Backtest', 'Demo Forward Test', 'Live'],
  HORIZONS: ['Intraday', 'Multi-Day Swing'],
  PAIRS: ('EURUSD GBPUSD AUDUSD NZDUSD USDJPY USDCAD EURGBP EURJPY EURAUD EURCAD EURNZD ' +
          'GBPJPY GBPAUD GBPCAD GBPNZD AUDJPY AUDCAD AUDNZD NZDJPY NZDCAD CADJPY').split(' '),
  VIOLATIONS: ['TP below 50p', 'R:R below bracket', 'Over-cap correlation', 'Moved SL against plan',
    'Risk above limit', 'Against D1 bias', 'Outside FXD bias', 'No structural SL', 'Traded in rollover window', 'Skipped 9-point gate'],
  GATE: { minTrades: 100, minExpectancy: 0.15, ddWarn: 15, ddFail: 20 },
  DEFAULT_COST_PIPS: 2,
  SESSIONS: [
    { name: 'Sydney', tz: 'Australia/Sydney', open: 8, close: 17 },
    { name: 'Tokyo', tz: 'Asia/Tokyo', open: 9, close: 18 },
    { name: 'London', tz: 'Europe/London', open: 8, close: 17 },
    { name: 'New York', tz: 'America/New_York', open: 8, close: 17 }
  ],
  CHECKLISTS: {
    weekly: { title: 'Sunday Weekly Anchor (20 min)', reset: 'week', items: [
      'Redraw PMH / PML (previous month high and low)',
      'Redraw PWH / PWL (previous week high and low)',
      'Redraw D1 flip zones (max 4–6 per chart)',
      'Check CFTC COT (Wed & Fri 3:30 PM New York = Thu & Sat 4:30 AM PHT; 3:30 AM during US daylight time)',
      'Check central bank rates and the Tier-1 calendar',
      'Review weekly levels against FXD FINAL'] },
    am: { title: 'Daily · Morning (PHT)', reset: 'day', items: [
      'Pre-session rollover and news check',
      'Save the current FXD snapshot',
      'Review shortlisted charts for a TP of at least 50 pips',
      'Place or prune pending orders'] },
    pm: { title: 'Daily · Before Sleep (PHT)', reset: 'day', items: [
      'Check the latest FXD snapshot and overnight news',
      'Prune pending orders that no longer qualify',
      'If triggered risk reached 2%, cancel the remaining pending orders',
      'Confirm stops and targets against the trade plan',
      'Review open positions if the saved direction changes'] },
    gate: { title: '9-Point Pre-Trade Execution Gate', reset: 'day', items: [
      'Outside the rollover window (wide spreads)',
      'FXD FINAL direction and minimum gap confirmed; typed scores double-checked',
      'Buy at support or sell at resistance; no chasing a breakout',
      'TP is at the next structure and at least 50 pips',
      'SL fits the TP bracket (÷2, ÷3 or ÷4, manual review at 300+ pips)',
      'Lot is at most 0.01 per $1,000',
      'Triggered trades stay within 2% total if this one fills',
      'No triggered trade already on the same currency',
      'SL and TP are set on the order'] }
  }
};

/* ================= 2. CLOCK ================= */
const Clock = {
  local(tz, now) {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' })
      .formatToParts(now).forEach(x => p[x.type] = x.value);
    return { day: p.weekday, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
  },

  fmt(min) {
    const m = ((min % 1440) + 1440) % 1440, h = Math.floor(m / 60);
    return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  },

  state(now) {
    const ph = new Date(now.getTime() + 8 * 3600e3);
    const phMin = ph.getUTCHours() * 60 + ph.getUTCMinutes();
    const ny = Clock.local('America/New_York', now);
    const closed = ny.day === 'Sat' || (ny.day === 'Fri' && ny.min >= 1020) || (ny.day === 'Sun' && ny.min < 1020);

    const sessions = Config.SESSIONS.map(s => {
      const l = Clock.local(s.tz, now);
      const shift = phMin - l.min;                 // local -> PH time, DST handled by Intl
      return {
        name: s.name,
        active: !closed && !['Sat', 'Sun'].includes(l.day) && l.min >= s.open * 60 && l.min < s.close * 60,
        start: ((s.open * 60 + shift) % 1440 + 1440) % 1440,
        end: ((s.close * 60 + shift) % 1440 + 1440) % 1440
      };
    });
    const london = sessions[2], newyork = sessions[3];
    sessions.push({ name: 'London–NY Overlap', active: london.active && newyork.active, start: newyork.start, end: london.end });

    // 5 PM New York is 5 AM PH (US daylight time) or 6 AM PH; warn until one hour after
    const rollEnd = (((phMin - ny.min + 1020) % 1440) + 1440) % 1440 + 60;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return {
      closed, sessions, rollEnd,
      rollover: !closed && phMin >= 300 && phMin < rollEnd,
      time: `${days[ph.getUTCDay()]}, ${ph.toISOString().slice(0, 10)} · ${ph.toISOString().slice(11, 19)} PHT`
    };
  },

  /* A trading day starts at 5 AM PHT, so a 1 AM check still belongs to the previous day */
  keys(now) {
    const d = new Date(now.getTime() + 3 * 3600e3);       // UTC+8 minus 5h
    const day = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() - d.getUTCDay());
    return { day, week: d.toISOString().slice(0, 10) };
  },

  phDate: value => {
    const t = value ? new Date(value) : new Date();
    return isNaN(t) ? '' : new Date(t.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  }
};

/* ================= 3. TRADE MODEL ================= */
const num = v => v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v);

const Trade = {
  pipSize: symbol => symbol.slice(3) === 'JPY' ? 0.01 : 0.0001,

  normalize(raw, i) {
    const symbol = String(raw.symbol || raw.pair || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 6);
    const direction = String(raw.direction || '').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
    const bias = raw.matrix && (raw.matrix.FINAL || raw.matrix.D1);
    return {
      id: String(raw.id || 'idx' + i).replace(/[^\w-]/g, ''),
      date: /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : (raw.createdAt ? Clock.phDate(raw.createdAt) : ''),
      createdAt: String(raw.createdAt || ''),
      symbol, direction,
      mode: Config.MODES.includes(raw.mode) ? raw.mode : '',
      horizon: Config.HORIZONS.includes(raw.horizon) ? raw.horizon : 'Intraday',
      gapScore: num(raw.gapScore !== undefined ? raw.gapScore : bias && bias.gap),
      entry: num(raw.entry), sl: num(raw.sl), tp: num(raw.tp), exit: num(raw.exit),
      dollarRisk: num(raw.dollarRisk), pnl: num(raw.pnl), manualR: num(raw.manualR), storedR: num(raw.r),
      slippagePips: num(raw.slippagePips), spreadPips: num(raw.spreadPips),
      frictionPips: num(raw.frictionPips), riskPct: num(raw.riskPct), slPips: num(raw.slPips), tpPips: num(raw.tpPips),
      violations: Array.isArray(raw.violations) ? raw.violations.map(String) : null,
      gates: Array.isArray(raw.gates) ? raw.gates : [],
      screenshot: String(raw.screenshot || ''), notes: String(raw.notes || ''),
      cancelled: raw.cancelled === true
    };
  },

  /* Returns { r, source, note } ; r is null while the trade is open */
  resolveR(t) {
    if (t.manualR !== null) return { r: t.manualR, source: 'manual' };
    if (t.pnl !== null && t.dollarRisk > 0) return { r: t.pnl / t.dollarRisk, source: 'P&L ÷ risk' };
    if (t.entry !== null && t.sl !== null && t.exit !== null) {
      const sign = t.direction === 'LONG' ? 1 : -1;
      const risk = (t.entry - t.sl) * sign;
      if (risk <= 0) return { r: null, source: '', note: 'SL is on the wrong side of entry. Use the initial SL.' };
      let r = (t.exit - t.entry) * sign / risk, source = 'prices';
      // Backtest fills have no spread in them; demo and live fills already do
      if (t.mode === 'Backtest') {
        const known = t.spreadPips !== null || t.slippagePips !== null;
        const cost = known ? (t.spreadPips || 0) + (t.slippagePips || 0)
          : t.frictionPips !== null ? t.frictionPips : Config.DEFAULT_COST_PIPS;
        r -= cost / (risk / Trade.pipSize(t.symbol));
        source = `prices less ${+cost.toFixed(2)}p cost`;
      }
      return { r, source };
    }
    return { r: t.storedR, source: t.storedR === null ? '' : 'saved' };
  },

  tpPips(t) {
    if (t.entry !== null && t.tp !== null) return Math.abs(t.tp - t.entry) / Trade.pipSize(t.symbol);
    return t.tpPips;
  },

  suggestions(t) {
    const out = [], tp = Trade.tpPips(t);
    const failed = id => t.gates.some(g => g && g.id === id && g.status === 'FAIL');
    if (tp !== null && tp < 50 - 1e-6) out.push('TP below 50p');
    if (failed('rr') && !(tp !== null && tp < 50)) out.push('R:R below bracket');
    if (failed('corr')) out.push('Over-cap correlation');
    if (failed('fxd')) out.push('Outside FXD bias');
    if (failed('matrix')) out.push('Against D1 bias');
    if (t.riskPct > 2 || failed('aggregate')) out.push('Risk above limit');
    return out;
  }
};

/* ================= 4. STATISTICS (pure functions) ================= */
const Stats = {
  mean: a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null,

  core(rs) {
    const n = rs.length;
    if (!n) return { n: 0, expectancy: null, sd: null, sqn: null };
    const wins = rs.filter(r => r > 0), rest = rs.filter(r => r <= 0);
    const p = wins.length / n;
    const avgWin = Stats.mean(wins) || 0, avgLoss = Stats.mean(rest) || 0;
    const expectancy = p * avgWin + (1 - p) * avgLoss;
    const sd = n > 1 ? Math.sqrt(rs.reduce((s, r) => s + (r - expectancy) ** 2, 0) / (n - 1)) : null;
    const usable = sd > 1e-9;
    return {
      n, p, avgWin, avgLoss, expectancy, sd,
      wins: wins.length, losses: rs.filter(r => r < 0).length, breakeven: rs.filter(r => r === 0).length,
      sqn: usable ? expectancy / sd * Math.sqrt(n) : null,
      sqn100: usable ? expectancy / sd * Math.sqrt(Math.min(n, 100)) : null,
      ci: sd === null ? null : 1.96 * sd / Math.sqrt(n)
    };
  },

  streaks(rs) {
    let current = 0, max = 0;
    rs.forEach(r => { current = r < 0 ? current + 1 : 0; max = Math.max(max, current); });
    return { current, max };
  },

  /* Uses $ equity when a start balance and every P&L exist; otherwise compounds R at risk % */
  drawdown(trades, startBalance, riskPct) {
    const dollars = startBalance > 0 && trades.length > 0 && trades.every(t => t.pnl !== null);
    let equity = dollars ? startBalance : 100, peak = equity, max = 0;
    trades.forEach(t => {
      equity = dollars ? equity + t.pnl : equity * (1 + t.r * (t.riskPct > 0 ? t.riskPct : riskPct) / 100);
      equity = Math.max(0, equity);
      peak = Math.max(peak, equity);
      max = Math.max(max, (peak - equity) / peak * 100);
    });
    const current = peak > 0 ? (peak - equity) / peak * 100 : 0;
    return { max, current, recovery: current < 100 ? current / (100 - current) * 100 : null,
             basis: dollars ? '$ P&L from start balance' : `R × risk % (${riskPct}% if a trade has none)` };
  },

  report(trades, settings) {
    const closed = trades.filter(t => !t.cancelled && t.r !== null)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    const rs = closed.map(t => t.r);
    const half = Math.floor(rs.length / 2);
    const flagged = trades.filter(t => !t.cancelled && t.violations && t.violations.length);
    return Object.assign(Stats.core(rs), {
      first: Stats.core(rs.slice(0, half)), second: Stats.core(rs.slice(half)),
      streak: Stats.streaks(rs),
      dd: Stats.drawdown(closed, settings.startBalance, settings.riskPct),
      violations: flagged.reduce((s, t) => s + t.violations.length, 0),
      violatedTrades: flagged.length
    });
  },

  audit(rep) {
    const g = Config.GATE;
    const checks = [
      { label: `≥ ${g.minTrades} closed trades`, value: String(rep.n), status: rep.n >= g.minTrades ? 'PASS' : 'FAIL' },
      { label: `Expectancy > +${g.minExpectancy}R after costs`,
        value: rep.expectancy === null ? '—' : rep.expectancy.toFixed(3) + 'R',
        status: rep.expectancy > g.minExpectancy ? 'PASS' : 'FAIL' },
      { label: `Max drawdown < ${g.ddWarn}–${g.ddFail}%`, value: rep.n ? rep.dd.max.toFixed(1) + '%' : '—',
        status: !rep.n || rep.dd.max >= g.ddFail ? 'FAIL' : rep.dd.max >= g.ddWarn ? 'WARN' : 'PASS' }
    ];
    const status = checks.some(c => c.status === 'FAIL') ? 'FAIL'
      : checks.some(c => c.status === 'WARN') ? 'WARN' : 'PASS';
    return { status, checks };
  }
};

/* ================= 5. STORE ================= */
const Store = {
  read(key) {
    let raw = null;
    try {
      raw = global.localStorage.getItem(key);
      return { ok: true, data: raw === null ? null : JSON.parse(raw), raw };
    } catch (e) { return { ok: false, data: null, raw }; }
  },

  write(key, data) {
    try { global.localStorage.setItem(key, JSON.stringify(data)); return true; }
    catch (e) { return false; }
  },

  /* Accepts a plain array (written by risk.html) or { entries: [] } */
  journal() {
    const r = Store.read(Config.KEYS.journal);
    const data = r.data === null && r.ok ? [] : r.data;
    const entries = Array.isArray(data) ? data : data && Array.isArray(data.entries) ? data.entries : null;
    if (!r.ok || !entries) return { readable: false, entries: [], wrapper: null, raw: r.raw };
    const list = entries.filter(x => x && typeof x === 'object')
      .map((x, i) => Object.assign({}, x, { id: String(x.id || 'idx' + i).replace(/[^\w-]/g, '') }));
    return { readable: true, entries: list, wrapper: Array.isArray(data) ? null : data };
  },

  /* Re-reads before every change so trades added by risk.html are never lost */
  update(change) {
    const j = Store.journal();
    if (!j.readable) return false;
    const entries = change(j.entries);
    const ok = Store.write(Config.KEYS.journal, j.wrapper ? Object.assign({}, j.wrapper, { entries }) : entries);
    if (ok) global.dispatchEvent(new CustomEvent('wagfx:journal-updated'));
    return ok;
  },

  checklists() {
    const saved = Store.read(Config.KEYS.checklists).data;
    const keys = Clock.keys(new Date()), out = { v: 1, lists: {} };
    Object.entries(Config.CHECKLISTS).forEach(([id, def]) => {
      const old = saved && saved.lists && saved.lists[id];
      const key = keys[def.reset];
      out.lists[id] = { key, done: def.items.map((_, i) => !!(old && old.key === key && old.done && old.done[i])) };
    });
    return out;
  },

  settings() {
    const s = Store.read(Config.KEYS.settings).data || {};
    return {
      startBalance: s.startBalance > 0 ? Number(s.startBalance) : null,
      riskPct: s.riskPct > 0 ? Number(s.riskPct) : 1,
      filter: Config.MODES.includes(s.filter) || s.filter === 'All' ? s.filter : null
    };
  }
};

/* ================= 6. EXPORT ================= */
const Exporter = {
  csv(trades) {
    const cell = v => {
      let s = v === null || v === undefined ? '' : String(v);
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;   // block spreadsheet formulas
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const head = ['Date', 'Pair', 'Direction', 'Mode', 'Horizon', 'Bias Gap', 'Entry', 'Initial SL', 'TP', 'Actual Exit',
      'Planned Risk $', 'Realized P&L $', 'Realized R', 'Slippage Pips', 'Spread Pips', 'Status', 'Rule Violations', 'Screenshot', 'Notes'];
    const rows = trades.map(t => [t.date, t.symbol.slice(0, 3) + '/' + t.symbol.slice(3), t.direction, t.mode, t.horizon,
      t.gapScore, t.entry, t.sl, t.tp, t.exit, t.dollarRisk, t.pnl,
      t.r === null ? null : Number(t.r.toFixed(4)), t.slippagePips, t.spreadPips,
      t.cancelled ? 'Not taken' : t.r === null ? 'Open / Planned' : 'Closed',
      (t.violations || []).join('; '), t.screenshot, t.notes]);
    return '\uFEFF' + [head].concat(rows).map(r => r.map(cell).join(',')).join('\r\n');
  },

  download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

/* ================= 7. UI ================= */
function mount(root) {
  let settings = Store.settings();
  let checks = Store.checklists();
  let journal = Store.journal();
  let editing = null;     // id being edited, or 'new'
  let armed = null;
  let tab = 'routine';
  let showAll = false;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = s => esc(s.slice(0, 3) + '/' + s.slice(3));
  const f = (n, d = 2) => n === null || n === undefined || !Number.isFinite(n) ? '—' : n.toFixed(d);
  const signed = (n, d = 2) => n === null || !Number.isFinite(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(d);
  const trades = () => journal.entries.map((raw, i) => {
    const t = Trade.normalize(raw, i);
    t.r = Trade.resolveR(t).r;
    return t;
  });

  if (!settings.filter) {   // start on the mode with the most closed trades
    const count = m => trades().filter(t => t.mode === m && t.r !== null).length;
    settings.filter = Config.MODES.reduce((best, m) => count(m) > count(best) ? m : best, 'Demo Forward Test');
  }

  const opts = list => list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  const inp = (k, text, type = 'number') =>
    `<label class="field">${text}<input name="${k}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal"' : ''}></label>`;

  root.innerHTML = `
    <h1>Journal</h1>
    <section class="card">
      <div class="row between"><b data-role="time"></b><span data-role="market"></span></div>
      <div class="sessions" data-role="sessions"></div>
      <div data-role="rollover"></div>
    </section>
    <div class="row tabs" role="tablist">
      <button role="tab" data-tab="routine">Checklists</button>
      <button role="tab" data-tab="journal">Journal</button>
      <button role="tab" data-tab="stats">Analytics</button>
    </div>

    <div data-panel="routine"></div>

    <div data-panel="journal">
      <section class="card">
        <div class="row between"><h2>Trades</h2><button class="primary" data-act="new">+ New trade</button></div>
        <div data-role="warn"></div>
        <form data-role="form" hidden autocomplete="off">
          <h3 data-role="formtitle"></h3>
          <div class="grid">
            ${inp('date', 'Date', 'date')}
            <label class="field">Pair<select name="symbol">${opts(Config.PAIRS.map(p => [p, p.slice(0, 3) + '/' + p.slice(3)]))}</select></label>
            <label class="field">Direction<select name="direction">${opts([['LONG', 'Long'], ['SHORT', 'Short']])}</select></label>
            <label class="field">Tag<select name="mode">${opts([['', 'Choose…']].concat(Config.MODES.map(m => [m, m])))}</select></label>
            <label class="field">Horizon<select name="horizon">${opts(Config.HORIZONS.map(h => [h, h]))}</select></label>
            ${inp('gapScore', 'Bias gap score')}
            ${inp('entry', 'Entry price')}
            ${inp('sl', 'Initial SL price')}
            ${inp('tp', 'TP price')}
            ${inp('exit', 'Actual exit price')}
            ${inp('dollarRisk', 'Planned risk $')}
            ${inp('pnl', 'Realized P&L $ (net)')}
            ${inp('manualR', 'R override (optional)')}
            ${inp('spreadPips', 'Spread pips')}
            ${inp('slippagePips', 'Slippage pips')}
          </div>
          <div class="alert c-muted" data-role="preview"></div>
          <h3>Rule violations</h3>
          <div class="checks">${Config.VIOLATIONS.map(v => `<label><input type="checkbox" name="violation" value="${esc(v)}">${esc(v)}</label>`).join('')}</div>
          <h3>Screenshot and notes</h3>
          ${inp('screenshot', 'Screenshot link (https://…)', 'url')}
          <label class="field" style="margin-top:8px">Notes<textarea name="notes" rows="3"></textarea></label>
          <label class="row" style="margin-top:8px"><input type="checkbox" name="cancelled"> Not taken / order cancelled (excluded from stats)</label>
          <div class="row" style="margin-top:10px">
            <button type="submit" class="primary">Save trade</button>
            <button type="button" data-act="cancel">Close</button>
            <button type="button" data-act="delete" class="c-loss">Delete</button>
          </div>
        </form>
        <div data-role="list"></div>
      </section>
      <section class="card">
        <h2>Journal export and backup</h2>
        <div class="row">
          <button data-act="csv">Export CSV (Excel)</button>
          <button data-act="backup">Backup JSON</button>
          <label class="btn">Restore JSON<input type="file" accept=".json,application/json" data-role="file" hidden></label>
        </div>
        <div class="muted" data-role="datamsg" style="margin-top:6px" aria-live="polite">Restore merges by trade ID and keeps trades that are not in the file.</div>
      </section>
    </div>

    <div data-panel="stats">
      <section class="card">
        <div class="grid">
          <label class="field">Data set<select data-set="filter">${opts(Config.MODES.map(m => [m, m]).concat([['All', 'All (mixed)']]))}</select></label>
          <label class="field">Start balance $ (optional)<input data-set="startBalance" type="number" inputmode="decimal" min="0"></label>
          <label class="field">Risk % for R-based drawdown<input data-set="riskPct" type="number" inputmode="decimal" min="0.1" step="0.1"></label>
        </div>
      </section>
      <section class="card" data-role="audit"></section>
      <section class="card"><h2>Statistics</h2><div class="stats" data-role="stats"></div><div class="muted" data-role="basis" style="margin-top:8px"></div></section>
    </div>`;

  const $ = r => root.querySelector(`[data-role="${r}"]`);
  const form = $('form');
  const field = k => form.elements.namedItem(k);

  /* ---------- session bar ---------- */
  function renderClock() {
    const c = Clock.state(new Date());
    $('time').textContent = c.time;
    $('market').innerHTML = c.closed ? '<span class="badge c-muted">Market closed (weekend)</span>' : '<span class="badge c-win">Market open</span>';
    const html = c.sessions.map(s => `<div class="session ${s.active ? 'on' : ''}">
      <b>${s.active ? '🟢' : '⚫'} ${s.name}</b><small>${Clock.fmt(s.start)} – ${Clock.fmt(s.end)}</small></div>`).join('');
    if ($('sessions').innerHTML !== html) $('sessions').innerHTML = html;
    const roll = c.rollover
      ? `<div class="alert c-loss" role="alert">⚠️ ROLLOVER WARNING (5:00–${Clock.fmt(c.rollEnd)} PHT): wide spreads. No new entries.</div>`
      : `<div class="muted" style="margin-top:6px">Rollover window: 5:00–${Clock.fmt(c.rollEnd)} PHT. Holidays are not tracked.</div>`;
    if ($('rollover').dataset.html !== roll) { $('rollover').innerHTML = roll; $('rollover').dataset.html = roll; }

    const keys = Clock.keys(new Date());
    if (Object.entries(Config.CHECKLISTS).some(([id, d]) => checks.lists[id].key !== keys[d.reset])) {
      checks = Store.checklists(); renderChecklists();
    }
  }

  /* ---------- checklists ---------- */
  function renderChecklists() {
    root.querySelector('[data-panel=routine]').innerHTML = Object.entries(Config.CHECKLISTS).map(([id, def]) => {
      const done = checks.lists[id].done, count = done.filter(Boolean).length, all = count === def.items.length;
      const status = id === 'gate'
        ? `<div class="verdict ${all ? 'c-win' : 'c-loss'}">${all ? '✅ READY — 9/9' : `⛔ DO NOT PLACE — ${count}/9`}</div>`
        : `<div class="progress"><div style="width:${count / def.items.length * 100}%"></div></div>`;
      return `<section class="card">
        <div class="row between"><h2>${def.title}</h2>
          <div class="row"><span class="muted">${count}/${def.items.length}</span><button data-reset="${id}">${id === 'gate' ? 'Reset for new order' : 'Reset'}</button></div></div>
        ${status}
        ${def.items.map((text, i) => `<label class="check ${done[i] ? 'done' : ''}">
          <input type="checkbox" data-list="${id}" data-i="${i}" ${done[i] ? 'checked' : ''}><span>${esc(text)}</span></label>`).join('')}
        <div class="muted" style="margin-top:6px">${def.reset === 'week' ? 'Clears every Sunday at 5 AM PHT.' : 'Clears daily at 5 AM PHT.'}</div>
      </section>`;
    }).join('');
  }

  function saveChecks() {
    checks.updatedAt = new Date().toISOString();
    Store.write(Config.KEYS.checklists, checks);
    renderChecklists();
  }

  /* ---------- journal ---------- */
  function renderList() {
    $('warn').innerHTML = journal.readable ? ''
      : '<div class="alert c-loss">wagfx_journal_v1 cannot be read. It was left untouched. Restore a JSON backup to replace it (the old value is kept aside).</div>';
    const all = trades().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    const shown = showAll ? all : all.slice(0, 50);
    $('list').innerHTML = (shown.map(t => {
      const status = t.cancelled ? '<span class="badge c-muted">Not taken</span>'
        : t.r === null ? '<span class="badge c-warn">Open / Planned</span>'
        : `<b class="${t.r > 0 ? 'c-win' : t.r < 0 ? 'c-loss' : 'c-muted'}">${signed(t.r)}R</b>`;
      const link = /^https?:\/\//i.test(t.screenshot) ? ` · <a href="${esc(t.screenshot)}" target="_blank" rel="noopener noreferrer">Screenshot</a>` : '';
      return `<div class="trade"><div>
          <b>${label(t.symbol)}</b> <span class="${t.direction === 'LONG' ? 'c-win' : 'c-loss'}">${t.direction === 'LONG' ? 'Long' : 'Short'}</span> ${status}
          <div class="muted">${esc(t.date)} · ${t.mode ? esc(t.mode) : '<span class="c-warn">untagged</span>'} · ${t.horizon}${t.gapScore !== null ? ' · gap ' + t.gapScore : ''}${t.pnl !== null ? ' · $' + f(t.pnl) : ''}${link}</div>
          ${t.violations && t.violations.length ? `<div class="c-loss muted">⚠️ ${esc(t.violations.join(', '))}</div>` : ''}
          ${t.notes ? `<div class="muted">${esc(t.notes.slice(0, 140))}</div>` : ''}
        </div><div><button data-edit="${t.id}">Edit</button></div></div>`;
    }).join('') || '<div class="muted" style="margin-top:8px">No trades yet. Add one here, or use “Send Trade to Journal” in the risk module.</div>') +
      (all.length > shown.length ? `<button data-act="showall" style="margin-top:8px">Show all ${all.length}</button>` : '');
  }

  function formValues() {
    const raw = {};
    ['date', 'symbol', 'direction', 'mode', 'horizon', 'screenshot', 'notes'].forEach(k => raw[k] = field(k).value);
    ['gapScore', 'entry', 'sl', 'tp', 'exit', 'dollarRisk', 'pnl', 'manualR', 'spreadPips', 'slippagePips']
      .forEach(k => raw[k] = num(field(k).value));
    raw.cancelled = field('cancelled').checked;
    raw.violations = [...form.querySelectorAll('[name=violation]:checked')].map(x => x.value);
    return raw;
  }

  function draft() {
    const base = journal.entries.find(x => x.id === editing) || {};
    const merged = Object.assign({}, base, formValues(), { r: null });
    return Trade.normalize(merged, 0);
  }

  function preview() {
    const t = draft(), res = Trade.resolveR(t), tp = Trade.tpPips(t);
    const bits = [res.r === null ? (res.note || 'Open trade: enter an exit, P&L or R to close it.') : `Realized ${signed(res.r)}R (${res.source})`];
    if (tp !== null) bits.push(`TP ${f(tp, 1)}p`);
    if (res.r !== null && t.pnl !== null && Math.sign(t.pnl) !== Math.sign(res.r)) bits.push('⚠️ P&L and R have different signs.');
    const hints = Trade.suggestions(t);
    if (hints.length) bits.push('Detected: ' + hints.join(', '));
    $('preview').textContent = bits.join(' · ');
  }

  function openForm(id) {
    editing = id;
    const raw = journal.entries.find(x => x.id === id);
    const t = raw ? Trade.normalize(raw, 0) : null;
    // Temporary options for historical trades must not leak into new entries.
    Array.from(field('symbol').options).filter(o => !Config.PAIRS.includes(o.value)).forEach(o => o.remove());
    form.reset();
    form.hidden = false;
    $('formtitle').textContent = t ? 'Edit trade' : 'New trade';
    root.querySelector('[data-act=delete]').hidden = !t;
    root.querySelector('[data-act=delete]').textContent = 'Delete';
    if (!t) {
      field('date').value = Clock.phDate();
      if (settings.filter !== 'All') field('mode').value = settings.filter;
    } else {
      ['date', 'symbol', 'direction', 'mode', 'horizon', 'gapScore', 'entry', 'sl', 'tp', 'exit', 'dollarRisk', 'pnl',
        'manualR', 'spreadPips', 'slippagePips', 'screenshot', 'notes'].forEach(k => {
        if (k === 'symbol' && !Config.PAIRS.includes(t.symbol)) field(k).add(new Option(t.symbol, t.symbol));
        field(k).value = t[k] === null ? '' : t[k];
      });
      field('cancelled').checked = t.cancelled;
      // Entries from the risk module have no flags yet: pre-tick what its gates detected
      const ticked = t.violations || Trade.suggestions(t);
      form.querySelectorAll('[name=violation]').forEach(x => x.checked = ticked.includes(x.value));
    }
    const historical = form.querySelector('[name=violation][value="Against D1 bias"]');
    historical.parentElement.hidden = !historical.checked;
    preview();
    form.scrollIntoView({ block: 'start' });
  }

  function closeForm() { editing = null; form.hidden = true; }

  function save() {
    const values = formValues(), t = draft(), res = Trade.resolveR(t);
    if (!values.date || !values.mode) { $('preview').textContent = '⚠️ Date and Tag are required.'; return; }
    if (Trade.suggestions(t).includes('TP below 50p') && !values.violations.includes('TP below 50p')) values.violations.push('TP below 50p');
    values.r = res.r;
    values.pair = values.symbol.slice(0, 3) + '/' + values.symbol.slice(3);
    values.updatedAt = new Date().toISOString();
    const id = editing;
    const ok = Store.update(entries => {
      if (id === 'new') {
        entries.push(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: values.updatedAt }, values));
        return entries;
      }
      return entries.map(x => x.id === id ? Object.assign({}, x, values) : x);
    });
    if (!ok) { $('preview').textContent = '⚠️ Not saved: storage is blocked, full or unreadable.'; return; }
    journal = Store.journal();
    closeForm(); renderList(); renderStats();
  }

  /* ---------- analytics ---------- */
  function renderStats() {
    root.querySelectorAll('[data-set]').forEach(el => {
      if (el !== document.activeElement) el.value = settings[el.dataset.set] === null ? '' : settings[el.dataset.set];
    });
    const mixed = settings.filter === 'All';
    const all = trades();
    const rep = Stats.report(mixed ? all : all.filter(t => t.mode === settings.filter), settings);
    const audit = Stats.audit(rep);
    const tone = { PASS: 'c-win', WARN: 'c-warn', FAIL: 'c-loss' };
    const untagged = all.filter(t => !t.mode && t.r !== null).length;
    const headline = mixed ? '<div class="verdict c-muted">Gate audit needs one data set, not mixed</div>'
      : `<div class="verdict ${tone[audit.status]}">${{ PASS: '✅ GATE PASS', WARN: '⚠️ PASS WITH CAUTION', FAIL: '⛔ GATE FAIL' }[audit.status]} · ${esc(settings.filter)}</div>`;

    $('audit').innerHTML = `<h2>Gate Audit</h2>${headline}
      <div class="row between muted"><span>Sample progress</span><span>${rep.n} / ${Config.GATE.minTrades}</span></div>
      <div class="progress"><div style="width:${Math.min(100, rep.n / Config.GATE.minTrades * 100)}%"></div></div>
      ${mixed ? '' : audit.checks.map(c => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--border)">
        <span>${c.label}</span><span>${c.value} <span class="badge ${tone[c.status]}">${c.status}</span></span></div>`).join('')}
      ${untagged ? `<div class="alert c-warn">${untagged} closed trade(s) have no tag and are ${mixed ? 'included only in this mixed view' : 'not counted here'}.</div>` : ''}`;

    let stability = 'Needs 20+ trades', cls = 'c-muted';
    if (rep.n >= 20) {
      const a = rep.first.expectancy, b = rep.second.expectancy;
      if (a > 0 && b > 0 && b >= a / 2) { stability = 'Stable'; cls = 'c-win'; }
      else if (b <= 0) { stability = 'Unstable: 2nd half not profitable'; cls = 'c-loss'; }
      else { stability = a <= 0 ? 'Mixed: 1st half not profitable' : 'Degrading: 2nd half under 50% of 1st'; cls = 'c-warn'; }
    }
    const stat = (name, value, sub = '') => `<div class="stat"><small>${name}</small><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    $('stats').innerHTML = [
      stat('Closed trades', rep.n, rep.n ? `${rep.wins}W · ${rep.losses}L · ${rep.breakeven}BE` : ''),
      stat('Win rate', rep.n ? f(rep.p * 100, 1) + '%' : '—'),
      stat('Avg win', rep.n ? signed(rep.avgWin) + 'R' : '—'),
      stat('Avg loss (non-wins)', rep.n ? signed(rep.avgLoss) + 'R' : '—'),
      stat('Expectancy', signed(rep.expectancy, 3) + 'R', rep.ci === null || rep.ci === undefined ? '' : `95% range ≈ ${signed(rep.expectancy - rep.ci)} to ${signed(rep.expectancy + rep.ci)}R`),
      stat('SQN', f(rep.sqn), rep.n > 100 ? `capped at N=100: ${f(rep.sqn100)}` : 'E ÷ StdDev × √N'),
      stat('1st half E / SQN', signed(rep.first.expectancy) + ' / ' + f(rep.first.sqn), rep.first.n + ' trades'),
      stat('2nd half E / SQN', signed(rep.second.expectancy) + ' / ' + f(rep.second.sqn), rep.second.n + ' trades'),
      stat('Stability', `<span class="${cls}" style="font-size:13px">${stability}</span>`),
      stat('Max drawdown', rep.n ? f(rep.dd.max, 1) + '%' : '—'),
      stat('Current drawdown', rep.n ? f(rep.dd.current, 1) + '%' : '—'),
      stat('Gain needed to recover', !rep.n ? '—' : rep.dd.recovery === null ? 'Account lost' : f(rep.dd.recovery, 1) + '%', 'DD ÷ (100 − DD)'),
      stat('Losing streak (now / max)', `${rep.streak.current} / ${rep.streak.max}`),
      stat('Rule violations', `<span class="${rep.violations ? 'c-loss' : 'c-win'}">${rep.violations}</span>`, `${rep.violatedTrades} trade(s)`)
    ].join('');
    $('basis').textContent = 'Drawdown basis: ' + rep.dd.basis + '. Measured on closed trades only; deposits and withdrawals are not tracked.';
  }

  function showTab(name) {
    tab = name;
    root.querySelectorAll('[data-panel]').forEach(p => p.hidden = p.dataset.panel !== name);
    root.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  }

  function refresh() {
    journal = Store.journal(); checks = Store.checklists();
    renderChecklists(); renderList(); renderStats();
  }

  /* ---------- restore ---------- */
  function restore(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    const incoming = Array.isArray(data) ? data : data && data.journal;
    if (!Array.isArray(incoming) || !incoming.every(x => x && typeof x === 'object' && (x.symbol || x.pair))) throw new Error('format');
    const current = Store.journal();
    if (!current.readable) {      // keep the unreadable value before replacing it
      global.localStorage.setItem(Config.KEYS.journal + '_corrupt_' + Date.now(), current.raw);
      global.localStorage.removeItem(Config.KEYS.journal);
    }
    const ok = Store.update(entries => {
      const byId = new Map(entries.map(x => [x.id, x]));
      incoming.forEach((x, i) => {
        const id = String(x.id || 'imp' + Date.now().toString(36) + i).replace(/[^\w-]/g, '');
        byId.set(id, Object.assign({}, x, { id }));
      });
      return [...byId.values()];
    });
    if (!ok) throw new Error('write');
    if (data.checklists && data.checklists.lists) Store.write(Config.KEYS.checklists, data.checklists);
    if (data.settings) { Store.write(Config.KEYS.settings, data.settings); settings = Store.settings(); settings.filter = settings.filter || 'Demo Forward Test'; }
    return incoming.length;
  }

  /* ---------- events ---------- */
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) showTab(b.dataset.tab);
    else if (b.dataset.reset) { checks.lists[b.dataset.reset].done.fill(false); saveChecks(); }
    else if (b.dataset.edit) openForm(b.dataset.edit);
    else if (b.dataset.act === 'new') openForm('new');
    else if (b.dataset.act === 'cancel') closeForm();
    else if (b.dataset.act === 'showall') { showAll = true; renderList(); }
    else if (b.dataset.act === 'delete') {
      if (armed !== editing) {
        armed = editing; b.textContent = 'Tap again to delete';
        setTimeout(() => { armed = null; b.textContent = 'Delete'; }, 3000);
        return;
      }
      const id = editing;
      Store.update(entries => entries.filter(x => x.id !== id));
      armed = null; journal = Store.journal(); closeForm(); renderList(); renderStats();
    }
    else if (b.dataset.act === 'csv') Exporter.download(`wagfx_journal_${Clock.phDate()}.csv`, Exporter.csv(trades()), 'text/csv;charset=utf-8');
    else if (b.dataset.act === 'backup') {
      if (!journal.readable) { $('datamsg').textContent = 'Cannot back up: the stored journal is unreadable.'; return; }
      Exporter.download(`wagfx_backup_${Clock.phDate()}.json`, JSON.stringify({
        app: 'wagfx-journal', v: 1, exportedAt: new Date().toISOString(),
        journal: journal.entries, checklists: checks, settings
      }, null, 2), 'application/json');
    }
  });

  form.addEventListener('submit', e => { e.preventDefault(); save(); });
  form.addEventListener('input', preview);

  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.list) { checks.lists[el.dataset.list].done[+el.dataset.i] = el.checked; saveChecks(); }
    else if (el.dataset.set) {
      const k = el.dataset.set;
      settings[k] = k === 'filter' ? el.value : Number(el.value) > 0 ? Number(el.value) : (k === 'riskPct' ? 1 : null);
      Store.write(Config.KEYS.settings, settings);
      el.blur(); renderStats();
    }
    else if (el.dataset.role === 'file') {
      const file = el.files[0];
      if (!file) return;
      file.text().then(text => {
        const n = restore(text);
        closeForm(); refresh();
        $('datamsg').textContent = `Restored ${n} trade(s) from ${file.name}.`;
      }).catch(() => $('datamsg').textContent = 'Restore failed: not a valid journal backup, or storage is full.');
      el.value = '';
    }
  });

  global.addEventListener('storage', refresh);
  global.addEventListener('wagfx:journal-updated', () => { journal = Store.journal(); renderList(); renderStats(); });

  renderClock(); renderChecklists(); renderList(); renderStats(); showTab(tab);
  const timer = setInterval(renderClock, 1000);
  return { refresh, showTab, destroy: () => clearInterval(timer), report: () => Stats.report(trades(), settings) };
}

/* ================= 8. PUBLIC API ================= */
global.WagFXJournal = { Config, Clock, Trade, Stats, Store, Exporter, mount };
if (!global.__WAGFX_SHELL__ && document.getElementById('wfx-journal')) global.wagfxJournal = mount(document.getElementById('wfx-journal'));

})(window);

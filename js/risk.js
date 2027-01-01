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
  STATUSES: ['Pending', 'Open', 'Positive-SL-Risk-Free', 'Watchlist', 'Cancelled', 'Closed', 'Archived']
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
    return { beyond: true };
  },

  /* Coach's method: the stop comes from the target distance */
  wagSl(tp) {
    const br = tp > 0 ? Calc.bracket(tp) : null;
    return br && br.req ? Math.floor(tp / br.req * 10 + 1e-9) / 10 : null;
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
  exposure(trades, balance) {
    const out = {};
    Config.CURRENCIES.concat('CHF').forEach(c => out[c] = { long: 0, short: 0 });
    trades.filter(active).forEach(t =>
      Calc.legs(t.symbol, t.direction).forEach(l => out[l.ccy][l.side] += Book.risk(t, balance)));
    return out;
  }
};

// Concurrent exposure. Fills move existing tickets. USD amounts stay fixed
// when balance changes. Legacy percent-only records retain their percentage.
const LIMIT = 2, EPS = 1e-9, PROTECTED = 'Positive-SL-Risk-Free';
const active = t => t.status === 'Open' || t.status === 'Pending';
const positive = n => Number.isFinite(n) && n > 0;
// Calendar week starts Monday 00:00 in Manila. Weekly losses are manually
// reconciled with the broker, since a journal date may be an entry date.
function phWeek(ms=Date.now()) {
  const d = new Date(ms + 28800000);
  if (!Number.isFinite(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay()+6)%7);
  return d.toISOString().slice(0,10);
}
const modeOf = value => ['coach','rulebook'].includes(value) ? value : 'strict';
const Book = {
  weekly(prefs, now=Date.now()) {
    const n=Number(prefs.lossPct);
    if (prefs.lossWeek!==phWeek(now) || !String(prefs.lossPct??'').trim() || !Number.isFinite(n) || n<0)
      return 'Update closed loss % for this PH week';
    return n>=4 ? 'Weekly stop reached (4%)' : '';
  },

  conflicts(list, symbol) {
    const currencies=[symbol.slice(0,3),symbol.slice(3)];
    return currencies.filter(c=>list.some(t=>(active(t)||t.status===PROTECTED) && (t.symbol.startsWith(c)||t.symbol.endsWith(c))));
  },

  rulebook(list, draft, prefs, matrix, now=Date.now()) {
    const stop=Book.weekly(prefs,now);
    if (stop) return stop;
    const overlap=Book.conflicts(list,draft.symbol);
    if (overlap.length) return 'Currency already reserved or open: '+overlap.join(', ');
    if (!matrix.info || !Number.isFinite(matrix.stamp) || now-matrix.stamp>=3600000 || matrix.stamp>now)
      return 'Refresh confirmed H1 scores';
    if (!matrix.shortlist.some(r=>r.symbol===draft.symbol && r.direction===draft.direction))
      return 'No matching confirmed bias';
    if (draft.retry && list.some(t=>t.retry && t.symbol===draft.symbol &&
        ['Open',PROTECTED,'Closed'].includes(t.status) &&
        phWeek(Date.parse(t.filledAt || t.createdAt))===phWeek(now)))
      return 'Re-entry already used this PH week';
    return '';
  },

  risk(t, balance) {
    return t.riskUSD != null && positive(balance) ? t.riskUSD / balance * 100 : t.riskPct;
  },

  summary(list, balance) {
    const open = list.filter(t => t.status === 'Open');
    const pending = list.filter(t => t.status === 'Pending');
    const sum = rows => rows.reduce((n,t) => n + Book.risk(t, balance), 0);
    const used = sum(open), waiting = sum(pending), total = used + waiting;
    return {open, pending, used, waiting, total, remaining: Math.max(0, LIMIT-used),
      available: Math.max(0, LIMIT-total), full: used >= LIMIT-EPS,
      breach: used > LIMIT+EPS, over: total > LIMIT+EPS,
      needsBalance: !positive(balance) && list.some(t => active(t) && t.riskUSD != null)};
  },

  // In Coach mode each candidate must still fit if it fills next.
  assess(list, draft, balance, cap, mode) {
    const s = Book.summary(list, balance);
    const coach = mode === 'coach';
    const add = Book.risk(draft, balance);
    const legs = Calc.legs(draft.symbol, draft.direction);
    const exposure = Calc.exposure(list, balance);
    const opened = Calc.exposure(s.open, balance);
    const overlap = legs.filter(l => opened[l.ccy][l.side] > 0);
    const tooMuch = map => legs.some(l => map[l.ccy][l.side] + add > cap+EPS);
    const potential = s.total + add;
    const aggregate = s.needsBalance || s.used + add > LIMIT+EPS ||
      (!coach && potential > LIMIT+EPS) ? 'FAIL' : potential > LIMIT+EPS ? 'WARN' : 'PASS';
    const currency = tooMuch(opened) || (!coach && tooMuch(exposure)) ? 'FAIL' :
      tooMuch(exposure) || overlap.length ? 'WARN' : 'PASS';
    const duplicate = draft.status === 'Pending' && s.pending.some(t => t.symbol === draft.symbol);
    const blocked = duplicate || aggregate === 'FAIL' || currency === 'FAIL';
    return {aggregate, currency, potential, overlap, duplicate, blocked};
  },

  review(t, s, balance, cap) {
    const reasons = [];
    if (s.needsBalance) return ['Check balance'];
    if (s.full) reasons.push('Open risk at limit');
    else if (s.used + Book.risk(t,balance) > LIMIT+EPS) reasons.push('Above remaining risk');
    const open = Calc.exposure(s.open, balance);
    for (const {ccy,side} of Calc.legs(t.symbol,t.direction)) {
      if (open[ccy][side] > 0) reasons.push('Also ' + side + ' ' + ccy);
      if (open[ccy][side] + Book.risk(t,balance) > cap+EPS) reasons.push(ccy+' cap exceeded');
    }
    return reasons;
  },

  change(ticket, next, now) {
    const allowed = {
      Watchlist:['Pending','Archived'], Pending:['Open','Cancelled'],
      Open:[PROTECTED,'Closed'], [PROTECTED]:['Open','Closed']
    };
    if (!allowed[ticket.status]?.includes(next)) return null;
    const update = { ...ticket, status:next, updatedAt:now };
    if (ticket.status === 'Pending' && next === 'Open') update.filledAt = now;
    if (ticket.status === 'Watchlist' && next === 'Pending') update.placedAt = now;
    return update;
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
                       positive(t.riskPct) && Config.STATUSES.includes(t.status) &&
                       (t.riskUSD == null || positive(t.riskUSD));
    const readable = r.ok && (r.data === null || (Array.isArray(r.data) && r.data.every(valid) &&
      r.data.every(t=>t.id!=null && /^[\w-]+$/.test(String(t.id))) &&
      new Set(r.data.map(t=>String(t.id))).size===r.data.length));
    return {
      readable,
      list: readable && r.data ? r.data.filter(valid).map(t => Object.assign({}, t, { id: String(t.id).replace(/[^\w-]/g, '') })) : []
    };
  },

  saveTrades(list) {
    const ok = Store.write(Config.KEYS.exposure, list);
    if (ok) global.dispatchEvent(new CustomEvent('wagfx:exposure-updated', { detail: list }));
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
      return {plannerSources:current?.plannerSources, shortlist: data?.shortlist || [], excluded: data?.excluded || [], stamp: data?.stamp,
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
  prefs.mode = modeOf(prefs.mode);
  prefs.cap = prefs.cap > 0 && prefs.cap <= Config.CAP_MAX ? Number(prefs.cap) : Config.CAP_DEFAULT;
  prefs.rates = Object.assign({}, prefs.rates);
  prefs.rateAt = Object.assign({}, prefs.rateAt);
  if (!ALL_PAIRS.includes(prefs.symbol)) prefs.symbol = 'EURUSD';
  // ADR and pips traveled belong to one day; never carry them over
  if (prefs.lossWeek!==phWeek()) prefs.lossPct='';
  if (prefs.marketDay !== phDay() || prefs.adrPeriod!==14) { prefs.adr = ''; prefs.traveled = ''; }

  let matrix = Store.matrix();
  let store = Store.trades();
  let clock = Clock.state(new Date());
  let journaled = '';
  let current = null;       // last evaluation
  let editingOrder = null;
  let failArmed = null;     // FAIL action waiting for a second tap

  const field = (k, label, extra = '') =>
    `<label class="field">${label}<input data-k="${k}" type="number" inputmode="decimal" min="0" step="any" ${extra}></label>`;

  root.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <h1>Risk Guard</h1>
      <b data-role="time"></b>
    </div>
    <section class="card book">
      <div class="book-fields">
        ${field('balance', 'Balance (USD)', 'placeholder="e.g. 6000"')}
        <label class="field">Risk mode<select data-role="mode">
          <option value="strict">Strict</option><option value="coach">Coach · Demo</option>
          <option value="rulebook">Rulebook v0.1 · Demo</option>
        </select></label>
      </div>
      <div data-role="weekly" hidden>
        ${field('lossPct','Closed losses this week (%) · enter 0 if none','placeholder="e.g. 1.25"')}
        <p class="muted">Mon 00:00 PH. Enter total realized losses after costs as a positive % of week-start balance. Update after each close. Pause at 4% and check pending orders.</p>
      </div>
      <div data-role="summary" aria-live="polite"></div>
      <div data-role="tracked" class="muted"></div>
      <p class="muted" data-role="policy"></p>
      <div data-role="warnings" aria-live="polite"></div>
    </section>

    <section class="card book">
      <h2>Order manager</h2>
      <div class="muted">Manual log only. Confirm fills, stops and cancellations at your broker first.</div>
      <details class="quick" data-role="quick">
        <summary data-role="qtitle">+ Quick add order</summary>
        <div class="book-fields">
          <label class="field">Pair<select data-role="qpair">${Config.PAIRS.map(s=>'<option>'+s+'</option>').join('')}</select></label>
          <label class="field">Side<select data-role="qside"><option value="LONG">BUY</option><option value="SHORT">SELL</option></select></label>
          <label class="field">Risk incl. costs<input data-role="qamount" type="number" min="0" step="any" inputmode="decimal" placeholder="Amount"></label>
          <label class="field">Unit<select data-role="qunit"><option value="usd">USD ($)</option><option value="pct">% of balance</option></select></label>
          <label class="field">Status<select data-role="qstatus"><option>Pending</option><option>Open</option><option>Watchlist</option></select></label>
          <button data-act="quick" class="primary">Save order</button>
        </div>
        <label class="broker-check" data-role="retryBox" hidden><input data-role="retry" type="checkbox"> Re-entry after SL · same bias, deeper level</label>
        <button data-act="cancel-edit" hidden>Cancel edit</button>
        <div data-role="qbias" class="muted" aria-live="polite"></div>
        <label class="broker-check"><input data-role="existing" type="checkbox"> Already placed at broker</label>
        <div class="muted">Tracking only. Use Trade setup below for lot sizing and entry checks. Watchlist ideas reserve no risk.</div>
      </details>
      <div data-role="bookmsg" role="status"></div>
      <div data-role="trades"></div>
      <details class="past"><summary data-role="pasttitle">History</summary><div data-role="past"></div></details>
    </section>
    <div data-role="clock"></div>

    <div data-role="plan" class="alert" hidden></div>
    <section class="card" data-role="setup">
      <h2>Trade setup</h2>
      <label class="broker-check" data-role="setupRetryBox" hidden><input data-role="setupRetry" type="checkbox"> Re-entry after SL · same bias, deeper level</label>
      <div class="grid">
        ${field('riskPct', 'Max risk per trade (%)')}
        <label class="field">Pair<select data-k="symbol"></select></label>
        <label class="field">Order type<select data-k="orderType">
          <option value="LIMIT"></option><option value="MANUAL">Manual Re-Entry</option></select></label>
      </div>
      <div class="row seg" style="margin-top:10px">
        <button class="long" data-dir="LONG">▲ Long</button>
        <button class="short" data-dir="SHORT">▼ Short</button>
      </div>
      <div class="grid" style="margin-top:10px">
        ${field('sl', 'Structural SL (pips) · blank = TP rule')}
        ${field('tp', 'Structural TP (pips)')}
        ${field('friction', 'Friction: spread + slippage (pips)')}
        ${field('adr', '14-day ADR (pips) · optional')}
        ${field('traveled', 'Pips traveled · optional')}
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
    </section>`;

  const $ = r => root.querySelector(`[data-role="${r}"]`);
  const input = k => root.querySelector(`[data-k="${k}"]`);
  const num = v => v === '' || v === null || v === undefined ? NaN : Number(v);
  const fmt = (n, d = 2) => Number.isFinite(n) ? n.toFixed(d) : '—';
  const pct = n => +n.toFixed(4) + '%';

  function phDay() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }

  function savePrefs() {
    prefs.marketDay = phDay();
    prefs.adrPeriod=14;
    if (!Store.write(Config.KEYS.prefs, prefs)) notifyBook('Settings could not be saved. Check storage.', true);
  }

  function fillForm() {
    // Keep a saved CHF setup legible until the user chooses an FXD pair.
    const list = Config.PAIRS.includes(prefs.symbol) ? Config.PAIRS : [...Config.PAIRS, prefs.symbol];
    input('symbol').innerHTML = list.map(s => `<option value="${s}">${Calc.label(s)}</option>`).join('');
    root.querySelectorAll('[data-k]').forEach(el => {
      el.value = prefs[el.dataset.k];
    });
    $('setupRetry').checked = prefs.setupRetry===true;
    $('mode').value = prefs.mode;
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

  function renderQuickBias() {
    const symbol = $('qpair').value;
    const row = matrix.shortlist.find(x=>x.symbol===symbol);
    const skipped = matrix.excluded?.find(x=>x.symbol===symbol);
    const hint = $('qbias');
    const stale = Date.now()-matrix.stamp >= 3600000;
    const mismatch = row && row.direction!==$('qside').value;
    const details = row ? (row.direction==='LONG'?'BUY ':'SELL ')+row.gap+(mismatch?' · Check side':'')
      : skipped ? skipped.reason+(skipped.gap==null?'':' · Gap '+skipped.gap) : 'No saved bias';
    hint.textContent = matrix.info ? symbol+' · '+details+' · '+matrix.info.at.replace('T',' ')+' PH'+(stale?' · Stale':'') : 'No FXD snapshot';
    hint.className = mismatch || stale || skipped ? 'c-warn' : 'muted';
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
      const fresh = global.FXDPlanner.plan(current, gap, p.symbol, p.prices, p.options);
      if (fresh.source!==p.source || fresh.reason || fresh.skip || fresh.direction !== p.direction || fresh.gap !== p.gap ||
          fresh.sl !== +prefs.sl || fresh.tp !== +prefs.tp ||
          fresh.entry !== p.entry || fresh.stop !== p.stop || fresh.target !== p.target ||
          Date.now()-fresh.stamp >= 3600000) return null;
      return fresh;
    } catch { return null; }
  }

  function applyPlan(p) {
    matrix = Store.matrix();
    if (p.skip || p.source!==matrix.plannerSources?.[p.symbol] || !matrix.info || matrix.info.at !== p.at || matrix.info.feed !== p.feed ||
        !matrix.shortlist.some(r=>r.symbol===p.symbol && r.direction===p.direction)) return false;
    Object.assign(prefs,{symbol:p.symbol,direction:p.direction,orderType:'LIMIT',sl:String(p.sl),
      tp:String(p.tp),adr:'',traveled:'',loggedId:null,plan:p});
    prefs.setupRetry=!!p.options?.previous;
    fillForm(); savePrefs(); renderResults();
    say('Review balance, costs, ADR and existing exposure before tracking.');
    if (positive(num(prefs.balance))) setTimeout(()=>$('setup').scrollIntoView?.({block:'start'}),0);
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
    const autoSl = prefs.sl === '' && !prefs.plan ? Calc.wagSl(v.tp) : null;
    if (autoSl !== null) v.sl = autoSl;
    const sizeStop = v.sl > 0 && v.friction >= 0 ? v.sl + v.friction : NaN;
    const lot = [v.balance,v.riskPct,sizeStop,pip.value].every(Number.isFinite)
      ? Calc.lots(v.balance, v.riskPct, sizeStop, pip.value) : null;
    // What the capped lot really risks, costs included. This is what uses the 2% budget.
    const lotUSD = lot && lot.rounded >= 0.01 ? lot.rounded * sizeStop * pip.value : null;
    const rr = Calc.ratios(v.sl, v.tp, v.friction);
    const adr = Calc.adr(v.adr, v.traveled, v.tp);
    const gates = [];
    const gate = (id, status, title, text) => gates.push({ id, status, title, text });

    if (prefs.plan) {
      if (!plan) gate('plan','FAIL','Planner','Plan expired or changed. Refresh in Trade Planner.');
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
    if (!rr && br?.beyond) gate('rr', 'WAIT', 'R:R bracket', 'No verified bracket at 300 pips or more. Set the SL from structure.');
    else if (!rr) gate('rr', 'WAIT', 'R:R bracket', 'Enter SL, TP and friction.');
    else if (!br) gate('rr', 'FAIL', 'R:R bracket', 'No bracket below 50 pips.');
    else if (autoSl !== null) gate('rr', 'PASS', 'R:R bracket', `SL ${autoSl}p = TP ÷ ${br.req} (${br.range}).`);
    else if (br.beyond)
      gate('rr', 'WARN', 'R:R bracket', 'No verified bracket at 300 pips or more. Review manually.');
    else if (rr.nominal + 1e-9 < br.req)
      gate('rr', 'FAIL', 'R:R bracket', `${br.range} needs at least 1:${br.req}; this is 1:${fmt(rr.nominal)}. SL must be ${+(Math.floor(v.tp / br.req * 10) / 10)}p or less, only if structure allows.`);
    else gate('rr', 'PASS', 'R:R bracket', `1:${fmt(rr.nominal)} meets 1:${br.req} for ${br.range}.`);

    // 5. ADR
    // Optional: the coach sets no ADR limit
    if (!adr) {
      if (prefs.adr !== '' || prefs.traveled !== '') gate('adr', 'WAIT', 'ADR feasibility', 'Enter ADR, pips traveled and TP, or clear both.');
    } else {
      const usage = adr.remaining > 0 ? `TP needs ${fmt(adr.pct, 0)}% of the ${fmt(adr.remaining, 0)}p remaining.` : 'No ADR remaining.';
      if (adr.pct > Config.ADR_WARN)
        gate('adr', 'WARN', 'Intraday ADR', `${usage} Review the multi-day horizon and overnight costs or skip.`);
      else gate('adr', 'PASS', 'ADR feasibility', usage);
    }

    const ticket = store.list.find(t => t.id === prefs.loggedId && active(t));
    const logged = !!ticket;
    // Recalculating a draft never reprices an already reserved ticket.
    const changed = logged && (lotUSD===null || Math.abs(ticket.riskUSD-lotUSD)>EPS ||
      ticket.lots!==lot?.rounded || (ticket.sizing && (ticket.sizing.frictionPips!==v.friction ||
        ticket.sizing.pipValue!==pip.value || ticket.sizing.balance!==v.balance)));
    if (changed) gate('saved','WARN','Saved exposure',
      ticket.sizing ? 'New sizing is a preview. Journal uses the saved ticket risk of $'+fmt(ticket.riskUSD)+'.' :
      'Sizing changed. Restore the original inputs before sending this older ticket to Journal.');
    const base = Calc.exposure(store.list, v.balance);
    const legs = Calc.legs(prefs.symbol, prefs.direction);
    const add = !logged && v.riskPct > 0 ? (lotUSD === null ? v.riskPct : lotUSD / v.balance * 100) : 0;
    const draft = {symbol:prefs.symbol, direction:prefs.direction, riskPct:add,
      status:prefs.orderType === 'LIMIT' ? 'Pending' : 'Open'};
    draft.retry=!!plan?.options?.previous || (prefs.mode==='rulebook' && (prefs.setupRetry===true || prefs.orderType==='MANUAL'));
    if (prefs.mode==='rulebook' && !logged) {
      const issue=Book.rulebook(store.list,draft,prefs,matrix);
      gate('rules',issue?'FAIL':'PASS','Rulebook v0.1',issue || 'Weekly budget, bias and currency reservation checked.');
    }
    const check = Book.assess(store.list,draft,v.balance,prefs.cap,prefs.mode);
    if (!store.readable) gate('corr','FAIL','Currency exposure','Check saved exposure before continuing.');
    else if (!(v.riskPct > 0)) gate('corr','WAIT','Currency exposure','Enter a risk %.');
    else {
      if (!logged && !prefs.plan && check.duplicate)
        gate('duplicate','FAIL','Pending order','Pending ticket already exists for this pair.');
      gate('corr',check.currency,'Currency exposure',
        check.currency === 'PASS' ? 'Within currency cap.' :
        'Check '+legs.map(l=>l.side+' '+l.ccy).join(' and ')+' against the '+pct(prefs.cap)+' cap and open positions.');
      gate('aggregate',check.aggregate,'Combined planned exposure',
        pct(check.potential)+' if all fill. '+(prefs.mode==='coach' ? 'Coach demo checks the next fill against 2% open risk.' : 'Strict reserves up to 2% across open and pending.'));
    }

    const ctx = matrixContext();
    const hit = ctx.FINAL;
    if (!matrix.info) gate('fxd', 'WAIT', 'FXD FINAL', 'Save a complete snapshot first.');
    else if (!hit) {
      const skipped = matrix.excluded.find(x=>x.symbol===prefs.symbol);
      gate('fxd','FAIL','FXD FINAL', skipped ? prefs.symbol+' · '+skipped.reason+
        (skipped.gap==null?'':' · Gap '+skipped.gap+' (minimum '+matrix.info.gap+')') : 'Pair is absent from the saved FINAL list.');
    }
    else if (hit.direction !== prefs.direction)
      gate('fxd', 'FAIL', 'FXD FINAL', 'Opposite direction to the saved FINAL bias.');
    else if (Date.now() - matrix.stamp >= 3600000)
      gate('fxd', 'WARN', 'FXD FINAL', 'Snapshot is at least one hour old. Recheck the bias.');
    else gate('fxd', 'PASS', 'FXD FINAL', `Matches the saved direction, gap ${hit.gap}.`);

    // 8. Rollover
    if (clock.spreadSpike) gate('time', 'WARN', 'Rollover window', 'Spread spike window. Avoid new entries.');

    const has = s => gates.some(g => g.status === s);
    const verdict = has('FAIL') ? 'FAIL' : has('WAIT') ? 'INCOMPLETE' : has('WARN') ? 'CAUTION' : 'PASS';
    return { ticket, changed, retry:draft.retry, v, pip, lot, lotUSD, autoSl, rr, adr, gates, verdict, base, legs, add, logged, ctx, plan };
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

    $('setupRetry').disabled=!!e.plan?.options?.previous || prefs.orderType==='MANUAL';
    $('setupRetry').checked=$('setupRetry').disabled || prefs.setupRetry===true;
    $('plan').hidden = !prefs.plan;
    $('plan').textContent = e.plan ? e.plan.symbol+' · Entry '+e.plan.entry+' · SL '+e.plan.stop+' · TP '+e.plan.target+
      ' · +1R '+e.plan.oneR+' · Review protection after costs. Size includes friction and a 0.01 lot cap per full $1,000. Editing pair, side, order or distances switches to manual.' :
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
      stat(e.changed?'Preview loss with friction':'Loss if SL hit, with friction', lot && v.friction >= 0 ? '$' + fmt(lot.rounded * (v.sl + v.friction) * pip.value) : '—'),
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

    input('sl').placeholder = e.autoSl === null ? '' : String(e.autoSl);
    const journalButton=root.querySelector('[data-act=journal]');
    journalButton.textContent=e.changed && e.ticket.sizing?'Send saved ticket to Journal':'Send Trade to Journal';
    journalButton.disabled = !canJournal(e);
    root.querySelector('[data-act=add]').disabled = !positive(v.balance) || !positive(v.riskPct) || e.logged || !store.readable || blocked(e);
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
      ? `<div class="alert c-loss" role="alert">⛔ Cap ${pct(cap)} breached: ${breaches.join(', ')}. Review open and pending tickets plus this draft.</div>` : '';
  }

  function renderTrades() {
    const balance = num(prefs.balance), coach = prefs.mode === 'coach';
    const s = Book.summary(store.list, balance);
    const money = p => positive(balance) ? '$'+fmt(balance*p/100) : '—';
    const label = p => s.needsBalance ? '—' : pct(p);
    const metric = (name,p) => `<div><small>${name}</small><b>${money(p)}</b>${label(p)}</div>`;
    const rulebook=prefs.mode==='rulebook';
    $('weekly').hidden=$('retryBox').hidden=$('setupRetryBox').hidden=!rulebook;
    $('policy').textContent = rulebook
      ? 'Rulebook demo · Strict 2% combined. Reserve each currency once, including protected positions. Mark retries manually (one per pair per PH week).'
      : coach
      ? 'Coach demo · Open risk is capped at 2%. Pending orders can fill together and exceed it. No automatic cancellations.'
      : 'Strict · Reserve up to 2% for open and pending combined. Keep extra ideas on the watchlist.';
    $('summary').innerHTML = '';
    $('tracked').textContent = '';
    $('trades').innerHTML = '';
    $('past').innerHTML = '';
    $('pasttitle').textContent = 'History';
    if (!store.readable) {
      $('warnings').innerHTML = '<div class="alert c-loss">Cannot read saved exposure. No records were changed.</div>';
      return;
    }
    const room = coach ? s.remaining : s.available;
    const used = coach ? s.used : s.total;
    $('summary').innerHTML = `
      <div class="budget-head"><b>${coach?'Open':'Reserved'} · ${label(used)} / 2%</b><b>${money(LIMIT)} max</b></div>
      <div class="meter"><div style="width:${s.needsBalance?0:Math.min(100,used/LIMIT*100)}%" class="${used>=LIMIT-EPS?'limit':''}"></div></div>
      <div class="metrics">${metric('Open risk',s.used)}${metric('Pending risk',s.waiting)}
        ${metric(coach?'Room to 2% open':'Unreserved',room)}${metric('If all fill',s.total)}</div>`;
    $('tracked').textContent = s.needsBalance ? 'Enter the current balance to check exposure.' :
      `${s.pending.length} pending · ${s.open.length} open at risk · ${pct(s.total)} combined`;
    const alerts = [];
    if (positive(balance) && store.list.some(t=>active(t) && positive(t.stopUSD))) {
      const estimate = rows => rows.reduce((n,t)=>n+(positive(t.stopUSD)?t.stopUSD:Book.risk(t,balance)*balance/100),0);
      $('summary').innerHTML += '<p class="muted">Estimated loss at SL incl. costs · $'+fmt(estimate(s.open))+
        ' open / $'+fmt(estimate(s.pending))+' pending. Limits use reserved budgets.</p>';
    }
    if (s.needsBalance) alerts.push('Balance missing. Risk totals unavailable.');
    else {
      if (s.full) alerts.push((s.breach?'Open risk over 2%.':'Open risk reached 2%.')+
        (s.pending.length?' Review and cancel remaining entry orders at the broker.':' No room for new risk.'));
      else if (s.over) alerts.push('If all fill, risk exceeds 2% by '+pct(s.total-LIMIT)+'. Review pending orders.');
      const totals = Calc.exposure(store.list,balance);
      const breaches = Object.entries(totals).flatMap(([ccy,row]) => ['long','short']
        .filter(side=>row[side]>prefs.cap+EPS).map(side=>side+' '+ccy+' '+pct(row[side])));
      if (breaches.length) alerts.push('Above '+pct(prefs.cap)+' if filled · '+breaches.join(', '));
    }
    const reviews = new Map(s.pending.map(t=>[t, Book.review(t,s,balance,prefs.cap)]));
    if (rulebook) {
      const pause=Book.weekly(prefs);
      if (pause) alerts.push(pause+' · pause new entries and review pending orders.');
      for (const t of s.pending) {
        const shared=Book.conflicts(store.list.filter(x=>x!==t),t.symbol);
        if (shared.length) reviews.get(t).push('Shared currency '+shared.join(', '));
        const status=global.FXDPlanner.monitor(t,matrix);
        if (status.startsWith('Review')) reviews.get(t).push(status);
      }
    }
    const flagged = s.pending.filter(t=>reviews.get(t).some(reason=>!reason.startsWith('Review') || reason.includes('cancel at broker')));
    if (flagged.length && !s.needsBalance) alerts.push('Review for cancellation · '+flagged.map(t=>t.symbol).join(', '));
    $('warnings').innerHTML = alerts.length ? `<div class="alert ${s.full || !coach?'c-loss':'c-warn'}">${alerts.join('<br>')}</div>` : '';

    const actions = {
      Watchlist:[['Pending','Move to pending'],['Archived','Archive']],
      Pending:[['Open','Triggered'],['Cancelled','Confirm cancelled']],
      Open:[[PROTECTED,'SL protected'],['Closed','Closed']],
      [PROTECTED]:[['Open','Restore risk'],['Closed','Closed']]
    };
    function ticket(t) {
      const risk = Book.risk(t,balance), notes = reviews.get(t) || [];
      if (rulebook && (t.status==='Open' || t.status===PROTECTED)) {
        const status=global.FXDPlanner.monitor(t,matrix);
        if (status) notes.push(status);
        if (Book.conflicts(store.list.filter(x=>x!==t && x.status!=='Pending'),t.symbol).length)
          notes.push('Currency already open on another trade');
      }
      const side = t.direction === 'LONG' ? 'BUY' : 'SELL';
      const buttons = actions[t.status];
      const status = t.status===PROTECTED?'SL protected':t.status;
      const stamp = Date.parse(t.updatedAt || t.createdAt);
      const date = Number.isFinite(stamp) ? new Date(stamp+28800000).toISOString().slice(0,16).replace('T',' ')+' PH' : '';
      const amount = positive(t.riskUSD)?'$'+fmt(t.riskUSD):buttons?money(risk):'Legacy';
      const amountText = amount + (positive(balance)||!t.riskUSD?' · '+pct(buttons?risk:t.riskPct):'');
      const description = t.status===PROTECTED?'Excluded · original '+amountText:amountText;
      return `<article class="ticket">
        <div class="ticket-head"><b>${t.symbol} <span class="${side==='BUY'?'c-win':'c-loss'}">${side}</span></b>
          <strong>${status}${t.retry?' · Retry':''}</strong></div>
        <div>${description}${buttons?'':' · '+date}</div>
        ${positive(t.stopUSD)?'<div class="muted">Estimated SL $'+fmt(t.stopUSD)+' · '+fmt(t.lots)+' lot</div>':''}
        ${notes.length?'<div class="c-warn">Review · '+notes.join(' · ')+'</div>':''}
        ${buttons?'<div class="ticket-actions">'+buttons.map(([next,name])=>
          `<button data-ticket="${t.id}" data-from="${t.status}" data-next="${next}">${name}</button>`).join('')+
          `<button data-ticket="${t.id}" data-from="${t.status}" data-next="edit">Edit</button></div>`:
          `<button class="delete-ticket" data-ticket="${t.id}" data-from="${t.status}" data-next="delete">Delete</button>`}
      </article>`;
    }
    const tickets = [...s.pending,...s.open,...store.list.filter(t=>t.status===PROTECTED || t.status==='Watchlist')];
    const past = store.list.filter(t=>!actions[t.status]).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
    $('trades').innerHTML = tickets.map(ticket).join('') || '<p class="muted">No active orders. Log one above or use Trade setup below.</p>';
    $('pasttitle').textContent = 'History ('+past.length+')';
    $('past').innerHTML = past.map(ticket).join('') || '<p class="muted">No closed, cancelled or archived orders.</p>';
  }

  function notifyBook(message, error=false) {
    $('bookmsg').className = error ? 'c-warn' : 'c-win';
    $('bookmsg').textContent = message;
  }

  function commitBook(list, message) {
    failArmed = null;
    const latest = Store.trades();
    if (!latest.readable || JSON.stringify(latest.list)!==JSON.stringify(store.list)) {
      refresh(); notifyBook('Orders changed. Check the list again.',true); return false;
    }
    const ok = Store.saveTrades(list);
    store = Store.trades();
    renderTrades(); renderResults();
    if (ok && $('warnings').innerHTML) message += ' · Check risk warnings above.';
    notifyBook(ok ? message : 'Storage unavailable. Change was not saved.', !ok || !!$('warnings').innerHTML);
    return ok;
  }

  function canReserve(ticket, existing, original=null) {
    const balance = num(prefs.balance);
    if (!positive(balance)) { notifyBook('Enter balance first.',true); return false; }
    const others = original ? store.list.filter(row=>row.id!==original.id) : store.list;
    const check = Book.assess(others,ticket,balance,prefs.cap,prefs.mode);
    const issue=prefs.mode==='rulebook' ? Book.rulebook(others,ticket,prefs,Store.matrix()) : '';
    if (!check.blocked && !issue) return true;
    const reason = issue || (check.duplicate ? 'Pending order already logged for '+ticket.symbol :
      check.aggregate==='FAIL' ? 'Exceeds 2% risk limit' : 'Exceeds currency cap');
    if (existing && global.confirm(reason+'. Confirm this matches an actual order already at your broker?')) return true;
    notifyBook(reason+'. Use Watchlist for ideas or verify existing broker orders.',true);
    return false;
  }

  function resetQuick() {
    editingOrder = null;
    $('retry').checked=false;
    $('qtitle').textContent = '+ Quick add order';
    $('qpair').innerHTML = Config.PAIRS.map(s=>'<option>'+s+'</option>').join('');
    $('qstatus').innerHTML = '<option>Pending</option><option>Open</option><option>Watchlist</option>';
    $('qstatus').value = 'Pending';
    $('qamount').value = '';
    $('existing').checked = false;
    root.querySelector('[data-act=quick]').textContent = 'Save order';
    root.querySelector('[data-act=cancel-edit]').hidden = true;
    renderQuickBias();
  }

  function startEdit(t) {
    if (!active(t) && ![PROTECTED,'Watchlist'].includes(t.status)) return;
    resetQuick();
    editingOrder = t;
    $('quick').open = true;
    $('qtitle').textContent = 'Quick add order · Edit '+t.symbol;
    if (!Config.PAIRS.includes(t.symbol)) $('qpair').innerHTML += '<option>'+t.symbol+'</option>';
    $('retry').checked=!!t.retry;
    $('qpair').value = t.symbol;
    $('qside').value = t.direction;
    const units = t.riskUSD == null || (t.riskUnit==='pct' && positive(num(prefs.balance))) ? 'pct' : 'usd';
    $('qunit').value = units;
    $('qamount').value = String(units==='pct'?+Book.risk(t,num(prefs.balance)).toFixed(10):t.riskUSD);
    // Releasing risk requires a separate confirmed cancellation, close or protective stop.
    const states = t.status==='Watchlist' ? ['Watchlist','Pending'] :
      t.status==='Pending' ? ['Pending','Open'] : t.status===PROTECTED ? [PROTECTED,'Open'] : ['Open'];
    $('qstatus').innerHTML = states.map(x=>'<option value="'+x+'">'+(x===PROTECTED?'SL protected':x)+'</option>').join('');
    $('qstatus').value = t.status;
    root.querySelector('[data-act=quick]').textContent = 'Save changes';
    root.querySelector('[data-act=cancel-edit]').hidden = false;
    notifyBook('');
    renderQuickBias();
    $('quick').scrollIntoView?.({block:'center'});
  }

  function quickAdd() {
    store = Store.trades();
    const balance = num(prefs.balance), inputRisk = num($('qamount').value);
    const symbol = $('qpair').value, direction = $('qside').value, status = $('qstatus').value;
    if (!store.readable) return renderTrades();
    const original = editingOrder;
    if (original && !store.list.some(row=>row.id===original.id && JSON.stringify(row)===JSON.stringify(original))) {
      renderTrades();
      return notifyBook('Order changed. Cancel edit and reopen the latest record.',true);
    }
    if (!positive(balance)) return notifyBook('Enter balance first.',true);
    const riskUSD = $('qunit').value==='pct' ? inputRisk*balance/100 : inputRisk;
    const riskPct = riskUSD/balance*100;
    const allowedPair = Config.PAIRS.includes(symbol) || original?.symbol===symbol;
    if (!positive(riskUSD) || !positive(riskPct) || riskUSD<0.01-EPS || !allowedPair ||
        !['LONG','SHORT'].includes(direction) || !['Watchlist','Pending','Open',PROTECTED].includes(status))
      return notifyBook('Enter a valid pair, side and risk of at least $0.01.',true);
    const now = new Date().toISOString();
    const fields = {symbol,direction,status,riskPct,riskUSD,riskUnit:$('qunit').value,pair:Calc.label(symbol)};
    if (prefs.mode==='rulebook') fields.retry=!!$('retry').checked;
    if (original) {
      const prior = status===original.status ? original : Book.change(original,status,now);
      if (!prior || (status===PROTECTED && original.status!==PROTECTED))
        return notifyBook('Confirm this status using the ticket buttons.',true);
      const changedPair = symbol!==original.symbol || direction!==original.direction;
      if (changedPair && status===PROTECTED)
        return notifyBook('Restore risk before changing a protected pair or side.',true);
      const t = {...prior,...fields,updatedAt:now};
      const oldRisk = Book.risk(original,balance);
      if (changedPair || Math.abs(oldRisk-riskPct)>EPS) {
        delete t.plan; delete t.stopUSD; delete t.lots; delete t.sizing;
      }
      if (active(t) && (changedPair || !active(original) || riskPct>oldRisk+EPS || (t.retry && !original.retry)) &&
          !canReserve(t,$('existing').checked,original)) return;
      if (status==='Open' && original.status!=='Open' &&
          !global.confirm('Confirm '+symbol+' is open at your broker?')) return;
      if (!commitBook(store.list.map(row=>row.id===t.id?t:row),symbol+' updated · '+(status===PROTECTED?'SL protected':status))) return;
      if (prefs.loggedId===t.id && (changedPair || Math.abs(oldRisk-riskPct)>EPS)) {
        prefs.loggedId=null;
        savePrefs(); renderResults();
      }
      resetQuick();
      $('quick').open=false;
      return;
    }
    if (status===PROTECTED) return;
    const t = {...fields,id:newId(),createdAt:now,orderType:status==='Open'?'MANUAL':'LIMIT'};
    if (status!=='Watchlist' && !canReserve(t,$('existing').checked)) return;
    if (commitBook([...store.list,t],symbol+' saved · '+status)) {
      $('qamount').value = '';
      $('retry').checked=false;
      $('existing').checked = false;
    }
  }

  function updateTicket({ticket:id,from,next}) {
    store = Store.trades();
    const t = store.list.find(row=>row.id===id);
    if (!store.readable || !t || t.status!==from) {
      renderTrades(); return notifyBook('Order changed. Check the list again.',true);
    }
    const now = new Date().toISOString();
    if (next==='edit') return startEdit(t);
    if (next==='delete') {
      if (!['Closed','Cancelled','Archived'].includes(t.status)) return;
      const question = 'Delete '+t.symbol+' ('+t.status+') from Risk Guard history? Your Journal and broker are unchanged.';
      if (global.confirm(question)) commitBook(store.list.filter(row=>row.id!==id),t.symbol+' deleted from history.');
      return;
    }
    const updated = Book.change(t,next,now);
    if (!updated) return;
    if (next==='Pending' && !canReserve(updated,false)) return;
    if (next==='Pending' && !updated.riskUSD) updated.riskUSD = updated.riskPct*num(prefs.balance)/100;
    if (next==='Cancelled' && !global.confirm('Has the broker confirmed cancellation of '+t.symbol+'? This only updates your log.')) return;
    if (next==='Closed' && !global.confirm('Confirm '+t.symbol+' is closed at your broker?')) return;
    if (next===PROTECTED && !global.confirm('Confirmed SL at breakeven or better for '+t.symbol+'? This excludes its risk from totals. Costs and slippage can still cause a loss.')) return;
    const ok = commitBook(store.list.map(row=>row===t?updated:row),
      t.symbol+' updated · '+(updated.status===PROTECTED?'SL protected':updated.status));
    if (ok && next==='Closed') {
      prefs.lossPct=input('lossPct').value='';
      savePrefs(); renderTrades(); renderResults();
    }
    if (ok && editingOrder?.id===id) resetQuick();
    if (ok && next==='Open' && $('warnings').innerHTML)
      $('warnings').scrollIntoView?.({block:'center'});
  }

  /* ---------- actions ---------- */
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const signature = () => JSON.stringify([prefs.symbol, prefs.direction, prefs.orderType, prefs.balance,
    prefs.riskPct, prefs.sl, prefs.tp, prefs.friction, prefs.adr, prefs.traveled, prefs.rates[prefs.symbol.slice(3)],prefs.plan]);
  const say = text => { failArmed = null; $('msg').textContent = text; };

  function blocked(e) {
    if (prefs.mode==='rulebook' && ['INCOMPLETE','FAIL'].includes(e.verdict)) return true;
    return e.gates.some(g => ['aggregate','corr','duplicate','rules'].includes(g.id) && g.status === 'FAIL') ||
      (!!prefs.plan && (!e.plan || ['INCOMPLETE','FAIL'].includes(e.verdict)));
  }

  /* FAIL stops a setup. Manual mode still lets a second tap record a ticket
     that is already at the broker, so exposure and journal stay accurate. */
  function passesFail(act, e) {
    if (e.verdict !== 'FAIL') return true;
    if (prefs.plan) return false;
    const key = act + signature() + prefs.mode + prefs.cap;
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
    if (!positive(e.v.riskPct) || !positive(e.v.balance) || !positive(e.v.balance*e.v.riskPct/100)) {
      say('Enter balance and risk first.'); return;
    }
    if (!passesFail('add', e)) return;
    const riskUSD = e.lotUSD ?? e.v.balance*e.v.riskPct/100;
    const trade = {
      ...(e.retry ? {retry:true} : {}),
      ...(e.plan ? {plan:e.plan} : {}),
      riskUSD,
      ...(e.lot?.rounded > 0 ? {lots:e.lot.rounded, stopUSD:riskUSD} : {}),
      ...(e.lotUSD!==null && e.rr ? {sizing:journalSizing(e)} : {}),
      id: newId(), symbol: prefs.symbol, pair: Calc.label(prefs.symbol), direction: prefs.direction,
      riskPct: riskUSD / e.v.balance * 100, status: prefs.orderType === 'LIMIT' ? 'Pending' : 'Open',
      orderType: prefs.orderType, createdAt: new Date().toISOString()
    };
    if (!Store.saveTrades([...store.list,trade])) { say('Could not save: browser storage is blocked or full.'); return; }
    store.list.push(trade);
    prefs.setupRetry=false;
    prefs.loggedId = trade.id;
    savePrefs(); renderTrades(); renderResults();
    say(`Added to exposure as ${trade.status}.`);
  }

  function journalSizing(e) {
    return {
      balance:e.v.balance, riskPct:e.lotUSD/e.v.balance*100, dollarRisk:e.lotUSD,
      slPips:e.v.sl, tpPips:e.v.tp, frictionPips:e.v.friction,
      pipValue:e.pip.value, conversionRate:prefs.rates[prefs.symbol.slice(3)] || null,
      lotsExact:e.lot.exact, lots:e.lot.rounded,
      nominalRR:e.rr.nominal, netRR:e.rr.net, breakevenWinRate:e.rr.breakeven
    };
  }

  function journalKey(e) {
    return e.ticket ? 'ticket:'+e.ticket.id : signature();
  }

  function canJournal(e) {
    return store.readable && e.lotUSD!==null && !!e.rr && !(e.changed && !e.ticket.sizing) &&
      !(prefs.plan && (!e.plan || e.verdict==='FAIL')) && journaled!==journalKey(e);
  }

  function sendJournal() {
    clock = Clock.state(new Date());
    store = Store.trades();
    matrix = Store.matrix();
    const e = evaluate();
    if (!canJournal(e) || !passesFail('journal', e)) return;
    const ok = Store.pushJournal({
      v: 1, id: newId(), createdAt: new Date().toISOString(), createdAtPHT: clock.time,
      symbol: prefs.symbol, pair: Calc.label(prefs.symbol), direction: prefs.direction, orderType: prefs.orderType,
      ...(e.ticket?.sizing || journalSizing(e)),
      ...(e.ticket ? {exposureId:e.ticket.id} : {}),
      adrPips: e.adr ? e.v.adr : null, traveledPips: e.adr ? e.v.traveled : null,
      pctRemainingADR: e.adr && Number.isFinite(e.adr.pct) ? e.adr.pct : null,
      verdict: e.verdict, gates: e.gates.map(g => ({ id: g.id, status: g.status, note: g.text })),
      ...(e.plan ? {plan:e.plan, entry:+e.plan.entry, sl:+e.plan.stop, tp:+e.plan.target,
        mode:'Demo Forward Test', notes:'FXD plan · '+e.plan.at.replace('T',' ')+' PH · Confirm actual fill before recording results.'} : {}),
      matrix: e.ctx
    });
    if (ok) journaled = journalKey(e);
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
      if (k==='lossPct') prefs.lossWeek=phWeek();
      prefs[k] = el.value;
      if (k === 'symbol') {
        prefs.setupRetry=false;
        prefs.sl = prefs.tp = prefs.adr = prefs.traveled = '';
        fillForm();
      }
      if (k === 'symbol' || k === 'riskPct') prefs.loggedId = null;
    } else return;
    say(''); savePrefs(); renderResults();
    if (['balance','lossPct'].includes(el.dataset.k)) renderTrades();
  }

  root.addEventListener('input', onEdit);

  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.role==='setupRetry') {
      prefs.setupRetry=el.checked;
      say(''); savePrefs(); renderResults();
    }
    else if (['qpair','qside'].includes(el.dataset.role)) renderQuickBias();
    else if (el.dataset.role === 'cap') {
      const c = Number(el.value);
      prefs.cap = c > 0 ? Math.min(c, Config.CAP_MAX) : Config.CAP_DEFAULT;
      el.value = prefs.cap; savePrefs(); renderTrades(); renderResults();
    } else if (el.dataset.role === 'mode') {
      prefs.mode = modeOf(el.value);
      say(''); savePrefs(); renderTrades(); renderResults();
    }
  });

  root.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.dir) {
      if (prefs.direction !== btn.dataset.dir) {
        delete prefs.plan;
        prefs.setupRetry=false;
        prefs.loggedId=null;
        prefs.direction=btn.dataset.dir;
      }
      say(''); savePrefs(); renderResults();
    }
    else if (btn.dataset.act === 'add') addTrade();
    else if (btn.dataset.act === 'journal') sendJournal();
    else if (btn.dataset.act==='quick') quickAdd();
    else if (btn.dataset.act==='cancel-edit') { resetQuick(); notifyBook('Edit cancelled.'); }
    else if (btn.dataset.ticket) updateTicket(btn.dataset);
  });

  function refresh() {
    const saved = Store.read(Config.KEYS.prefs).data;
    if (saved) {
      prefs.balance = saved.balance ?? '';
      prefs.mode = modeOf(saved.mode);
      prefs.lossWeek=saved.lossWeek;
      prefs.lossPct=saved.lossWeek===phWeek()?saved.lossPct:'';
      input('lossPct').value=prefs.lossPct??'';
      prefs.cap = saved.cap > 0 && saved.cap <= Config.CAP_MAX ? Number(saved.cap) : Config.CAP_DEFAULT;
      input('balance').value = prefs.balance;
      $('mode').value = prefs.mode;
      $('cap').value = prefs.cap;
    }
    matrix = Store.matrix(); store = Store.trades();
    renderQuickBias(); renderTrades(); renderResults();
  }

  global.addEventListener('storage', refresh);
  global.addEventListener('wagfx:matrix-updated', refresh);

  let previousHour = Math.floor(Date.now() / 3600000);
  const tick = () => {
    clock = Clock.state(new Date());
    const hour = Math.floor(Date.now() / 3600000);
    if (renderClock() || previousHour !== hour) {
      if (prefs.mode==='rulebook') {
        if (prefs.lossWeek!==phWeek()) prefs.lossPct=input('lossPct').value='';
        renderTrades();
      }
      renderResults(); renderQuickBias();
    }
    previousHour = hour;
  };
  fillForm(); renderQuickBias(); renderTrades(); renderClock(); renderResults();
  const timer = setInterval(tick, 1000);
  return { refresh, applyPlan, destroy: () => clearInterval(timer), evaluate: () => current };
}

/* ================= 6. PUBLIC API ================= */
global.WagFXRisk = { Config, Calc, Clock, Store, Book, mount };
if (!global.__WAGFX_SHELL__ && document.getElementById('wfx-risk')) global.wagfxRisk = mount(document.getElementById('wfx-risk'));

})(window);

/* Dependency-free FXD snapshot model. Keep only source inputs in storage. */
(function (root) {
  'use strict';
  const key = 'fxd_scores_v1';
  const currencies = 'AUD CAD EUR GBP JPY NZD USD'.split(' ');
  const pairs = ('AUDCAD AUDJPY AUDNZD AUDUSD CADJPY EURAUD EURCAD EURGBP EURJPY EURNZD EURUSD ' +
    'GBPAUD GBPCAD GBPJPY GBPNZD GBPUSD NZDCAD NZDJPY NZDUSD USDCAD USDJPY').split(' ');
  const frames = ['D1', 'H4', 'H1'];
  const formats = ['final', 'card', 'votes', 'boxes'];

  function check(ok, message) {
    if (!ok) throw new Error(message);
  }

  function vote(price, high, low) {
    check([price, high, low].every(n => Number.isFinite(n) && n > 0) && high >= low, 'Invalid price or box bounds.');
    return price > high ? 1 : price < low ? -1 : 0;
  }

  function count(s) {
    const match = /^(?:\+([1-6])\/-([1-6])|([+-]?[0-6]))$/.exec(s);
    check(match, 'Use scores like +4/-1, -2 or 0.');
    const up = match[1] ? +match[1] : Math.max(0, +s);
    const down = match[2] ? +match[2] : Math.max(0, -s);
    check(up + down <= 6, 'Each currency has only six pairs.');
    return { up, down };
  }

  // Keep tied counts on both sides until the final cross-timeframe decision.
  function resolve(row) {
    const pos = row.map(({up, down}) => up >= down ? up : 0);
    const neg = row.map(({up, down}) => down >= up ? down : 0);
    const p = Math.max(...pos), m = Math.max(...neg);
    if (p >= 4 && m >= 4) return 'i';
    if (p !== m) return p > m ? p : -m;
    if (p <= 1) return 0;
    const plus = pos.some((x, i) => x === p && neg[i] !== p);
    const minus = neg.some((x, i) => x === m && pos[i] !== m);
    return plus === minus ? 0 : plus ? p : -m;
  }

  function parse(format, text) {
    check(formats.includes(format) && typeof text === 'string' && text.length <= 20000, 'Check the input format or length.');
    const isPair = format === 'votes' || format === 'boxes';
    const keys = isPair ? pairs : currencies;
    let input = text.toUpperCase().trim().replace(/[−–]/g, '-').replace(/\s*\/\s*/g, '/');
    if (format === 'card') {
      input = input.replace(/^\s*(?:=+\s*)?(?:WAGSCOREBOT|WAGFOREX SCORECARD)(?:\s*=+)?\s*$/gm, '')
        .replace(/^([A-Z]{3})\s*\n\s*(?=D1\b)/gm, '$1 ');
    }
    const rows = {};
    let boxWidth;
    for (const line of input.split(/\r?\n/).filter(l => l.trim())) {
      const [id, ...fields] = line.trim().split(/\s*[,;|]\s*|\s+/);
      check(keys.includes(id), 'Expected a supported symbol at the start of each line.');
      check(!rows[id], 'Duplicate row for ' + id);
      try {
        if (format === 'card' && /\b(?:D1|H4|H1)\b/.test(line)) {
          const match = /^\s*[A-Z]{3}\s+D1\s*:?\s*(\S+?)\s*(?:\||,|;|\s)\s*H4\s*:?\s*(\S+?)\s*(?:\||,|;|\s)\s*H1\s*:?\s*(\S+)\s*$/.exec(line);
          check(match, 'Expected D1, H4, H1 in order.');
          fields.splice(0, fields.length, ...match.slice(1));
        }
        const width = {final: 1, card: 3, votes: 3, boxes: fields.length === 13 ? 13 : 7}[format];
        check(fields.length === width && fields.every(Boolean), 'Expected ' + width + ' value(s).');
        if (format === 'final') {
          check(/^([+-]?[0-6]|I|INVALID)$/.test(fields[0]), 'Choose -6 to +6 or i.');
          rows[id] = fields[0].startsWith('I') ? 'i' : Number(fields[0]);
        } else if (format === 'card') rows[id] = fields.map(count);
        else if (format === 'votes') {
          check(fields.every(x => /^(?:[+-]?1|0)$/.test(x)), 'Votes must be +1, 0 or -1.');
          rows[id] = fields.map(Number);
        } else {
          check(fields.every(x => /^\d+(?:\.\d+)?$/.test(x)), 'Use positive decimal prices.');
          if (boxWidth && width !== boxWidth) throw new Error('Use the same box format for all pairs.');
          boxWidth = width;
          const [price, ...bounds] = fields.map(Number);
          const stride = bounds.length / frames.length;
          rows[id] = frames.map((_, i) => {
            const [high, low, high3, low3] = bounds.slice(i*stride, (i+1)*stride);
            if (stride === 2) return vote(price, high, low);
            check(low > 0 && high >= low && low3 > 0 && high3 >= low3, 'Invalid candle high/low.');
            return vote(price, Math.max(high, high3), Math.min(low, low3));
          });
        }
      } catch (error) { throw new Error(id + ' · ' + error.message); }
    }
    const missing = keys.filter(k => rows[k] == null);
    check(!missing.length, 'Missing ' + missing.join(', '));
    if (!isPair) return rows;
    const counts = Object.fromEntries(currencies.map(c => [c, frames.map(() => ({up: 0, down: 0}))]));
    for (const pair of pairs) {
      rows[pair].forEach((v, i) => {
        if (!v) return;
        counts[pair.slice(0,3)][i][v > 0 ? 'up' : 'down']++;
        counts[pair.slice(3)][i][v > 0 ? 'down' : 'up']++;
      });
    }
    return counts;
  }

  function calculate(format, text, threshold = 5) {
    check(Number.isInteger(threshold) && threshold >= 5 && threshold <= 12, 'Invalid gap.');
    const data = parse(format, text);
    if (format === 'card') frames.forEach((tf,i) => {
      const total = currencies.reduce((n,c) => n + data[c][i].up - data[c][i].down, 0);
      check(currencies.reduce((n,c) => n + data[c][i].up, 0) <= pairs.length, tf + ' exceeds 21 votes.');
      check(total === 0, tf + ' votes do not balance. Check the signs and counts.');
    });
    const scores = {};
    for (const c of currencies) {
      const raw = format === 'final' ? null : data[c];
      const value = raw ? resolve(raw) : data[c];
      const tf = raw && value && value !== 'i'
        ? frames[raw.findIndex(r => (value > 0 ? r.up : r.down) === Math.abs(value))] : null;
      scores[c] = { raw, value, tf };
    }
    const shortlist = [], excluded = [];
    for (const symbol of pairs) {
      const a = scores[symbol.slice(0,3)], b = scores[symbol.slice(3)];
      const invalid = a.value === 'i' || b.value === 'i';
      const diff = invalid ? null : a.value - b.value;
      const gap = invalid ? null : Math.abs(diff);
      const reason = invalid ? 'Invalid currency' : gap < threshold ? 'Below gap' :
        Math.max(Math.abs(a.value), Math.abs(b.value)) < 4 ? 'Both neutral' : '';
      if (reason) excluded.push({symbol, gap, reason});
      else {
        const delta = Math.abs(a.value) - Math.abs(b.value);
        const tf = delta > 0 ? a.tf : delta < 0 ? b.tf : frames.find(f => a.tf === f || b.tf === f) || null;
        shortlist.push({symbol, gap, direction: diff > 0 ? 'LONG' : 'SHORT', tf});
      }
    }
    shortlist.sort((a,b) => b.gap - a.gap);
    return {scores, shortlist, excluded};
  }

  function evaluate(snapshot, gap) {
    check(snapshot && /^[A-Za-z0-9_.-]{1,32}$/.test(snapshot.feed || '') && typeof snapshot.feed === 'string', 'Enter a feed name such as OANDA.');
    check(typeof snapshot.at === 'string' && /^20\d\d-\d\d-\d\dT\d\d:00$/.test(snapshot.at) &&
      Number.isFinite(Date.parse(snapshot.at + 'Z')) && new Date(snapshot.at + 'Z').toISOString().slice(0,16) === snapshot.at,
      'Use a valid hourly close in Manila time.');
    const stamp = Date.parse(snapshot.at + ':00+08:00');
    check(stamp <= Date.now(), 'The H1 close is in the future.');
    return {...calculate(snapshot.format, snapshot.text, gap), stamp};
  }

  function validate(state) {
    check(state && state.v === 1 && ['fxd','legacy'].includes(state.source) &&
      Number.isInteger(state.gap) && state.gap >= 5 && state.gap <= 12, 'Invalid FXD settings.');
    if (state.current !== null) evaluate(state.current, state.gap);
    if (state.previous !== null) evaluate(state.previous, state.gap);
    // Older backups may have the retired mode selected. Keep their FXD snapshots.
    return state.source === "legacy" ? {...state, source:"fxd"} : state;
  }

  function load() {
    const saved = root.localStorage.getItem(key);
    return saved === null ? {v:1, source:'fxd', gap:5, current:null, previous:null} : validate(JSON.parse(saved));
  }

  const api = {key, currencies, pairs, frames, formats, vote, resolve, calculate, evaluate, validate, load};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FXD = api;
})(globalThis);

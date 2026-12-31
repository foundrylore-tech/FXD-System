/* The Pine companion uses the same tenths of a pip throughout. */
(function (root) {
  'use strict';
  const FXD = root.FXD;
  const names = ['PDH','PDL','PWH','PWL','PMH','PML'];
  const digits = symbol => symbol.endsWith('JPY') ? 3 : 5;
  const price = (symbol, ticks) => (ticks / 10 ** digits(symbol)).toFixed(digits(symbol));

  function ticks(symbol, value) {
    const n = Number(value) * 10 ** digits(symbol);
    if (!/^\d+(\.\d+)?$/.test(String(value)) || n < 1 || n > 1e10 || Math.abs(Math.round(n) - n) > 1e-5)
      throw Error('Use positive prices with up to ' + digits(symbol) + ' decimals.');
    return Math.round(n);
  }

  function plan(snapshot, gap, symbol, prices) {
    const {shortlist, stamp} = FXD.evaluate(snapshot, gap);
    const row = shortlist.find(x => x.symbol === symbol);
    if (!row) return {reason:'No qualifying bias for this pair.'};
    if (!Array.isArray(prices) || prices.length !== 7) throw Error('Enter the H1 close and six previous levels.');
    const [ref,...values] = prices.map(x => ticks(symbol, x));
    for (let i=0; i<6; i+=2) {
      if (values[i] < values[i+1]) throw Error(names[i] + ' is below ' + names[i+1] + '.');
    }
    const levels = values.map((v,i) => ({v, name:names[i]})).sort((a,b) => a.v-b.v);
    const support = levels.filter(l => l.v < ref).at(-1);
    const resistance = levels.find(l => l.v > ref);
    const name = v => names[values.indexOf(v)];
    const label = l => l ? name(l.v) + ' ' + price(symbol,l.v) : 'None';
    const context = {...row, stamp, feed:snapshot.feed, at:snapshot.at, threshold:gap, prices:prices.map(String),
      support:label(support), resistance:label(resistance)};
    const sign = row.direction === 'LONG' ? 1 : -1;
    const entry = sign === 1 ? support : resistance;
    if (!entry) return {...context, reason:'Wait for a pullback level on the entry side.'};
    const ahead = levels.filter(l => sign*(l.v-ref)>0).sort((a,b) => sign*(a.v-b.v));
    const target = ahead.find(l => sign*(l.v-entry.v)>=500);
    if (!target) return {...context, reason:'No target beyond the close with at least 50 pips from entry.'};
    const reward = Math.abs(target.v-entry.v);
    const br = root.WagFXRisk.Calc.bracket(reward/10);
    if (br.beyond) return {...context, reason:'Target is 400+ pips away. Review manually.'};
    const risk = Math.floor(reward/br.req);
    const stop = entry.v - sign*risk;
    if (stop <= 0) return {...context, reason:'Invalid stop price.'};
    return {...context, entry:price(symbol,entry.v), entryName:name(entry.v), stop:price(symbol,stop),
      target:price(symbol,target.v), targetName:name(target.v), extended:target.v !== ahead[0].v,
      sl:risk/10, tp:reward/10, rr:br.req};
  }

  function parseAlert(text) {
    const line = text.trim().split(/\r?\n/).find(x => x.startsWith('FXD2|'));
    const a = line?.trim().split('|');
    if (a?.length !== 13 || !FXD.pairs.includes(a[3]) || !/^(?:[5-9]|1[0-2])$/.test(a[4]))
      throw Error('Paste a complete FXD2 hourly export from FXD Bias + Lines.');
    const [,feed,at,symbol,threshold,scores,...prices] = a;
    const parts = scores.split(',');
    if (parts.length !== 7 || !parts.every(x=>/^(?:i|[+-]?[0-6])$/.test(x))) throw Error('Invalid FINAL values.');
    const current = {feed,at,format:'final',text:FXD.currencies.map((c,i)=>c+' '+parts[i]).join('\n')};
    const gap = Number(threshold);
    prices.forEach(x => ticks(symbol,x));
    for (let i=1; i<=5; i+=2) if (+prices[i] < +prices[i+1]) throw Error('Check the previous ranges.');
    FXD.evaluate(current,gap);
    return {current, gap, symbol, prices};
  }

  function monitor(ticket, matrix, now = Date.now()) {
    if (ticket.status !== 'Pending') return '';
    if (!matrix.info || !Number.isFinite(matrix.stamp)) return 'Review · missing snapshot';
    if (ticket.plan && ticket.plan.feed !== matrix.info.feed) return 'Review · feed changed';
    if (ticket.plan && ticket.plan.stamp > matrix.stamp) return 'Review · older snapshot';
    const hit = matrix.shortlist.find(x => x.symbol === ticket.symbol);
    if (!hit || hit.direction !== ticket.direction) return hit ? 'Review · bias flipped' : 'Review · bias removed';
    if (now - matrix.stamp >= 3600000) return 'Review · stale snapshot';
    return ticket.plan && ticket.plan.stamp !== matrix.stamp ? 'Bias matches · recheck levels' : 'Bias matches';
  }

  root.FXDPlanner = {plan,parseAlert,monitor,names};
})(globalThis);

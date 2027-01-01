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

  function plan(snapshot, gap, symbol, prices, options={}) {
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
    const source = snapshot.plannerSources?.[symbol];
    const context = {...row, source, stamp, feed:snapshot.feed, at:snapshot.at, threshold:gap, prices:prices.map(String),
      support:label(support), resistance:label(resistance)};
    const sign = row.direction === 'LONG' ? 1 : -1;
    // Keep the target beyond the close. Retry farther pullbacks only when
    // the nearer entry has no qualifying target. Never invent a price.
    const previous = options.previous ? ticks(symbol,options.previous) : null;
    const entries = levels.filter(l => sign*(ref-l.v)>0 && (!previous || sign*(previous-l.v)>0))
      .sort((a,b) => sign*(b.v-a.v));
    if (!entries.length) return {...context, reason:'Wait for a pullback level on the entry side.'};
    const ahead = levels.filter(l => sign*(l.v-ref)>0).sort((a,b) => sign*(a.v-b.v));
    let entry, target;
    for (const candidate of entries) {
      target = ahead.find(l => sign*(l.v-candidate.v)>=500);
      if (target) { entry=candidate; break; }
    }
    if (!target) return {...context, reason:'No target beyond the close with at least 50 pips from any eligible entry.'};
    const reward = Math.abs(target.v-entry.v);
    const br = root.WagFXRisk.Calc.bracket(reward/10);
    if (br.beyond) return {...context, reason:'Target is 300+ pips away. Review manually.'};
    const risk = Math.floor(reward/br.req);
    const stop = entry.v - sign*risk;
    if (stop <= 0) return {...context, reason:'Invalid stop price.'};
    const route=(Math.abs(ref-entry.v)+reward)/10;
    const adr=options.adr ? Number(options.adr) : null;
    if (options.adr && (!Number.isFinite(adr) || adr<=0)) throw Error('Enter a positive ADR14 in pips.');
    const driver=row.tf || options.driver || '';
    const projection=options.projection || '';
    if (!['','H1','H4','D1'].includes(driver) || !['','BUY','SELL','OFF'].includes(projection))
      throw Error('Check the driver and projected direction.');
    const lost=projection && projection!==(sign===1?'BUY':'SELL');
    const skip=!!(adr && route>adr && driver==='H1' && lost);
    return {...context, options:{adr,driver,projection,previous:options.previous || ''}, route, skip,
      deeper:entry.v!==entries[0].v, oneR:price(symbol,entry.v+sign*risk),
      obstacle:target.v!==ahead[0].v?label(ahead[0]):'', entry:price(symbol,entry.v), entryName:name(entry.v), stop:price(symbol,stop),
      target:price(symbol,target.v), targetName:name(target.v), extended:target.v !== ahead[0].v,
      sl:risk/10, tp:reward/10, rr:br.req};
  }

  function parseAlert(text) {
    const line = text.trim().split(/\r?\n/).find(x => x.startsWith('FXD2|'));
    const a = line?.trim().split('|');
    let options={};
    if (a?.length===17) {
      const [tag,adr,driver,projection]=a.splice(13);
      if (tag!=='R1' || !/^\d+(?:\.\d{1,2})?$/.test(adr) || !(+adr>0 && Number.isFinite(+adr)) ||
          !['H1','H4','D1'].includes(driver) || !['BUY','SELL','OFF'].includes(projection))
        throw Error('Invalid ADR14 / H1 projection in export.');
      options={adr,driver,projection};
    }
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
    // Pair-specific inputs can change even when the hourly FINAL scores do not.
    current.plannerSources = {[symbol]:JSON.stringify([prices.map(Number),Number(options.adr)||null,
      options.driver||'',options.projection||''])};
    return {current, gap, symbol, prices, options};
  }

  function monitor(ticket, matrix, now = Date.now()) {
    const pending=ticket.status==='Pending';
    if (!pending && !['Open','Positive-SL-Risk-Free'].includes(ticket.status)) return '';
    if (!matrix.info || !Number.isFinite(matrix.stamp)) return 'Review · missing snapshot';
    if (ticket.plan && ticket.plan.feed !== matrix.info.feed) return 'Review · feed changed';
    if (ticket.plan && ticket.plan.stamp > matrix.stamp) return 'Review · older snapshot';
    if (now - matrix.stamp >= 3600000) return 'Review · stale snapshot';
    const hit = matrix.shortlist.find(x => x.symbol === ticket.symbol);
    if (!hit || hit.direction !== ticket.direction) {
      const reason=hit?'bias flipped':'bias removed';
      return 'Review · '+reason+(pending?' · cancel at broker':' · review exit, protect gains if possible, never widen SL');
    }
    if (ticket.plan?.stamp===matrix.stamp && ticket.plan.source!==matrix.plannerSources?.[ticket.symbol])
      return 'Review · updated Planner inputs';
    if (!pending) return '';
    return ticket.plan && ticket.plan.stamp !== matrix.stamp ? 'Bias matches · recheck levels' : 'Bias matches';
  }

  root.FXDPlanner = {plan,parseAlert,monitor,names};
})(globalThis);

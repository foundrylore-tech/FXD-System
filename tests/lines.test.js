'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const read = name => readFileSync(require.resolve('../pinescript/' + name), 'utf8');
const pine = read('fxd_bias_lines.pine');
const FXD = require('../js/fxd');

test('One manual overlay exposes the full shortlist without trade planning filters', () => {
  assert.ok(pine.startsWith('//@version=6\n'));
  assert.equal(pine.match(/^indicator\(/gm).length, 1);
  assert.doesNotMatch(pine, /strategy\.|No TP|stopPx|nearest\(|entry=|target=|risk=|reward=/);
  assert.ok(pine.includes('mode=input.string("Confirmed H1"'));
  assert.ok(pine.includes('view=input.string("Pairs"'));
  assert.ok(pine.includes('minGap=input.int(5,'));
  assert.ok(pine.includes('chartGap=ready?f_gap(baseScore,quoteScore):0'));
  assert.match(pine,/^ready=chartOK and allowed and sameFeed and clockOK and continuous and miss==0 and px>0$/m);
  assert.match(pine,/^fresh=ready and barstate.isrealtime and not live and not stale/m);
  const pairs=[...pine.matchAll(/=f_pair\("([A-Z]+)",v(\w+),v(\w+),t(\w+),t(\w+)\)/g)];
  assert.deepEqual(pairs.map(m=>m[1]),FXD.pairs);
  for (const [,pair,a,b,x,y] of pairs) assert.deepEqual([a+b,x+y],[pair,pair]);
  for (const [name,prefix] of [['longs','buy'],['shorts','sell'],['changes','ev']])
    assert.ok(pine.includes(name+'='+FXD.pairs.map((_,i)=>prefix+i).join('+')));
});

test('Six prior levels use native periods and distinct drawing styles', () => {
  assert.equal((pine.match(/=f_prior\("/g) || []).length, 3);
  assert.equal((pine.match(/^plot\(/gm) || []).length, 6);
  assert.match(pine,/f_level\(.+var line ln=line.new.+var label lb=label.new.+var box zone=box.new/);
  for (const [unit, word, width, style] of [['D','Day',1,'dashed'],['W','Week',2,'solid'],['M','Month',3,'solid']]) {
    const u = unit.toLowerCase();
    assert.ok(pine.includes(`[${u}h,${u}l]=f_prior("1${unit}")`));
    for (const side of ['H','L']) {
      const name = 'P'+unit+side, value = u+side.toLowerCase();
      assert.ok(pine.includes(`plot(drawOK and use${word}?${value}:na,"${name}",display=display.data_window)`));
      const draw = pine.split('\n').find(l => l.startsWith('draw'+name+'='));
      assert.ok(draw.includes(`barstate.islast and f_level("${name}",${value},use${word},`));
      assert.ok(draw.includes(`,${width},line.style_${style},`));
    }
  }
});

test('Only levels on the pullback side are highlighted and the zone is optional',()=>{
  assert.match(pine,/^px=prev\?px1:px0$/m);
  assert.match(pine,/^widthPips=input.float\(0,/m);
  assert.match(pine,/pip=syminfo.currency=="JPY"\?0.01:0.0001/);
  assert.match(pine,/pull=enabled and ready and not stale and \(\(chartGap>0 and v<px\) or \(chartGap<0 and v>px\)\)/);
  assert.match(pine,/pad=pull and radius>0\?radius:float\(na\)/);
  assert.match(pine,/box.set_lefttop\(zone,start,y\+pad\),box.set_rightbottom\(zone,bar_index\+3,y-pad\)/);
});

// Translate just the fixed offsets from f_prior into array indices, using broker
// candles with explicit start/end times. Never synthesize weekend bars.
const range = pine.split('\n').find(l => l.startsWith('f_prior('));
function prior(bars, asOf) {
  const offsets = [...range.matchAll(/(high|low)\[(\d+)\]/g)];
  const i = bars.findIndex(b => b.start <= asOf && asOf < b.end);
  if (i < 0) return null;
  return offsets.map(([, key, offset]) => bars[i - Number(offset)]?.[key]);
}
const bar = (start,end,high,low) => ({start: Date.parse(start),end: Date.parse(end),high,low});
test('Completed candles across weekends, holidays and month rollovers', () => {
  assert.ok(range.includes('[high[1],low[1],time,time_close]'));
  assert.ok(range.includes('lookahead=barmerge.lookahead_on'));
  assert.ok(range.includes('s<ct and ct<=e'));
  const ranges = [
    [bar('2025-01-16T22:00Z','2025-01-17T22:00Z',4,1),bar('2025-01-19T22:00Z','2025-01-20T22:00Z',9,0)],
    [bar('2025-01-12T22:00Z','2025-01-17T22:00Z',4,1),bar('2025-01-19T22:00Z','2025-01-24T22:00Z',9,0)],
    [bar('2024-12-01T22:00Z','2024-12-31T22:00Z',4,1),bar('2025-01-01T22:00Z','2025-01-31T22:00Z',9,0)],
    [bar('2024-12-23T22:00Z','2024-12-24T22:00Z',4,1),bar('2024-12-25T22:00Z','2024-12-26T22:00Z',9,0)]
  ];
  for (const bars of ranges) {
    const [prev, next] = bars;
    assert.deepEqual(prior(bars,prev.start),[undefined,undefined]);
    assert.equal(prior(bars,prev.end),null);
    assert.deepEqual(prior(bars,next.start),[4,1]);
    assert.deepEqual(prior(bars,next.end-1),[4,1]);
    assert.equal(prior(bars,next.end),null);
  }
});

test('Historical reference prices remain outside the live script',()=>{
  const refs=[[1.11789,1.10687,1.11019,1.10021],[1.03300,1.02650,1.03544,1.01772]];
  for(const v of refs.flat()) assert.ok(!pine.includes(v.toFixed(5)));
  // UOB FX Insights and Mizuho weekly reports linked in README.
  const reports=[[1.1178,1.1067,1.1102,1.1002],[1.0330,1.0264,1.0354,1.0177]];
  const errors=reports.map((row,i)=>row.map((v,j)=>+Math.abs((v-refs[i][j])*10000).toFixed(1)));
  assert.deepEqual(errors,[[0.9,1.7,0.1,0.1],[0,1,0.4,0.2]]);
});

// Replay the actual arithmetic expressions for the score/shortlist, not the market data requests.
// Only this small expression subset is shared between Pine and JS. A TradingView smoke test is separate.
test('The manual shortlist reproduces both reference cards, including pairs with no target',()=>{
  const vm=require('node:vm');
  const rows=pine.split('\n');
  const ctx=vm.createContext({math:Math,int:Math.trunc,minGap:5},{codeGeneration:{strings:false,wasm:false}});
  const names=['f_up','f_dn','f_code','f_p','f_m','f_pos','f_neg','f_mp','f_mn','f_onlyUp','f_onlyDn','f_side','f_pick','f_final','f_gap'];
  const translate=s=>s.replace(/\band\b/g,'&&').replace(/\bor\b/g,'||');
  for (const name of names) {
    const [sig,body]=rows.find(l=>l.startsWith(name+'(')).split('=>');
    vm.runInContext('function '+sig+'{return '+translate(body)+'}',ctx,{timeout:1000});
  }
  const read=[...pine.matchAll(/^\[([a-z]{2})1,.+\]=f_read\("([A-Z]+)"\)/gm)];
  const assignments=rows.filter(l=>/^[a-z]{3}[123] = f_code|^v[A-Z]{3} = f_final/.test(l));
  for(const card of require('./cards.json')){
    for(const [,alias,pair] of read)
      card.votes[pair].forEach((v,i)=>{ctx[alias+(i+1)]=v;});
    vm.runInContext(assignments.join('\n'),ctx,{timeout:1000});
    for (const c of FXD.currencies)
      assert.equal(ctx['v'+c],card.final[c]==='i'?99:card.final[c]);
    const gaps={};
    for(const pair of FXD.pairs){
      const gap=ctx.f_gap(ctx['v'+pair.slice(0,3)],ctx['v'+pair.slice(3)]);
      if(gap) gaps[pair]=gap;
    }
    assert.deepEqual(gaps,card.gaps);
  }
  assert.equal(ctx.f_gap(-5,6),-11);
  assert.equal(ctx.f_gap(3,-3),0);
  assert.equal(ctx.f_gap(99,6),0);
  ctx.minGap=8;
  assert.equal(ctx.f_gap(0,-6),0);
});

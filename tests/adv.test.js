'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const FXD=require('../js/fxd');
const read=name=>readFileSync(require.resolve('../pinescript/'+name),'utf8');
const live=read('fxd_bias_lines.pine');

test('Android and Pine copies are complete and keep ADV disabled by default',()=>{
  assert.equal(live,read('FXD-Bias-Lines.txt'));
  assert.match(live,/showAdv=input.bool\(false,/);
  assert.match(live,/adv=showAdv\?f_digits\(0\)/);
  assert.match(live,/basic=f_digits\(1\)/);
  assert.match(live,/f_chart\(\)=>.*f_levels\(1\)/);
  assert.match(live,/x=both%1000,y=int\(both\/1000\)/);
  assert.match(live,/\[packed,packed\[1\],time_close,time_close\[1\]\]/);
  assert.match(live,/END FXD BIAS \+ LINES\s*$/);
  assert.doesNotMatch(live,/^[ \t]/m);
  for(const line of live.split('\n')) {
    const stack=[];
    for(const c of line.replace(/"[^"]*"/g,'').replace(/\/\/.*/,'')) {
      if ('(['.includes(c)) stack.push(c);
      if (')]'.includes(c)) assert.equal(stack.pop(),c===')'?'(':'[',line);
      assert.notEqual(c,'"');
    }
    assert.equal(stack.length,0,line);
  }
});

test('Packing preserves all 27 BASIC triplets with ADV on, off or unavailable',()=>{
  const all=Array.from({length:27},(_,i)=>[Math.floor(i/9),Math.floor(i/3)%3,i%3]);
  const pack=([a,b,c])=>100*a+10*b+c;
  const unpack=n=>[Math.floor(n/100),Math.floor(n/10)%10,n%10];
  for(const b of all) for(const a of [null,...all]){
    const value=pack(b)+1000*(a?pack(a):999);
    assert.deepEqual(unpack(value%1000),b);
    const high=Math.floor(value/1000);
    assert.deepEqual(high===999?null:unpack(high),a);
  }
});

test('All 42 count rows use six signed contributions from their own timeframe',()=>{
  const alias=new Map([...live.matchAll(/^\[([a-z]{2})1,.+\]=f_read\("([A-Z]+)"\)/gm)].map(m=>[m[2],m[1]]));
  assert.deepEqual([...alias.keys()],FXD.pairs);
  for(const c of FXD.currencies) {
    const code=c.toLowerCase();
    for(let i=1;i<=6;i++) {
      const row=live.split('\n').find(l=>l.startsWith(code+i+' = f_code('));
      const expected=FXD.pairs.filter(p=>p.includes(c)).map(p=>(p.startsWith(c)?'':'-')+alias.get(p)+i);
      assert.deepEqual(row.split('(')[1].slice(0,-1).split(', ' ).sort(),expected.sort());
    }
    assert.ok(live.includes('v'+c+' = f_final('+[1,2,3].map(i=>code+i).join(', ')+')'));
    assert.ok(live.includes('"'+c+'",'+[4,5,6].map(i=>code+i).join(',')+')'));
  }
});

// These are rounded daily aggregates, NOT a direct OANDA replay. See README for dates and sources.
// Columns are day, week and month, each high then low. The same observations are used for both tests.
const ranges={
  AUDJPY:[[76.32,75.67,76.54,75.41,76.54,73.83],[76.43,76.06,75.63,74.85,75.67,73.35]],
  EURJPY:[[122.02,120.98,122.50,121.06,122.65,119.99],[122.09,121.73,122.46,121.19,121.30,119.25]],
  GBPJPY:[[144.19,142.27,143.64,141.17,147.95,140.84],[144.36,142.43,146.80,141.98,141.84,139.32]]
};
// Keep the original readings as test data only, separate from the chart.
const refs={
  EURUSD:[1.127, 1.12497, 1.11639, 1.10604, 1.09633],
  AUDCAD:[0.91508, 0.91414, 0.91122, 0.9064, 0.90588, 0.89779, 0.8889],
  EURAUD:[1.63141, 1.60717, 1.60232, 1.59657],
  AUDJPY:[76.545, 76.323, 75.673, 75.376, 73.826],
  EURJPY:[122.65, 122.504, 122.023, 121.064, 120.987, 119.992],
  GBPJPY:[148.873, 147.959, 144.19, 143.644, 142.289, 141.163, 140.834],
};
function matches(ref,levels,pips){
  const available=[...new Set(levels)].sort((a,b)=>b-a);
  return ref.filter(x=>{
    const i=available.findIndex(y=>Math.abs(x-y)<=pips*0.01+1e-9);
    if(i<0) return false;
    available.splice(i,1);
    return true;
  }).length;
}
test('34 screenshot levels, one-to-one matching and independent JPY subset sensitivity',()=>{
  assert.equal(Object.keys(refs).length,6);
  for(const r of Object.values(refs)) assert.deepEqual(r,[...new Set(r)].sort((a,b)=>b-a));
  assert.equal(Object.values(refs).flat().length,34);
  assert.equal(matches([76.545,76.54],[76.54,76.54],2),1);
  const totals=tol=>[0,1].map(i=>Object.keys(ranges).reduce((sum,k)=>sum+matches(refs[k],ranges[k][i],tol),0));
  assert.deepEqual(totals(1),[15,1]);
  assert.deepEqual(totals(2),[16,1]);
  assert.deepEqual(totals(5),[17,2]);
  assert.deepEqual(totals(10),[17,3]);
});

test('2020 AUDJPY separates W1 alone from W1+W2 at the chart price',()=>{
  const [a,b]=ranges.AUDJPY;
  assert.equal(FXD.vote(75.098,a[2],a[3]),-1);
  assert.equal(FXD.vote(75.098,Math.max(a[2],b[2]),Math.min(a[3],b[3])),0);
});

test('2024 and 2025 EURUSD spot checks at approximate live screenshot prices',()=>{
  // Monthly, weekly, daily unions. Each prediction is one pair contribution, not the currency total.
  const votes=(p,boxes)=>boxes.map(([hi,lo])=>FXD.vote(p,hi,lo));
  assert.deepEqual(votes(1.11695,[[1.1202,1.0710],[1.1155,1.1002],[1.1189,1.1068]]),[0,1,0]);
  assert.deepEqual(votes(1.03011,[[1.0937,1.0332],[1.0437,1.0177],[1.0331,1.0261]]),[-1,0,0]);
  assert.equal(FXD.vote(1.11695,1.0948,1.0710),1);
});

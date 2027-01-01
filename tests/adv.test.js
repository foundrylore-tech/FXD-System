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
  assert.match(live,/digits=j<3\?both%1000:int\(both\/1000\)/);
  assert.match(live,/\[packed,packed\[1\],time_close,time_close\[1\]\]/);
  assert.match(live,/END FXD BIAS \+ LINES\s*$/);
  assert.doesNotMatch(live,/\t|\bf_col\b/);
  const functions=new Set();
  let last='';
  for (const line of live.trimEnd().split('\n')){
    const code=line.trimStart();
    if(!code || code.startsWith('//')) continue;
    const indent=line.length-code.length;
    const prior=last.length-last.trimStart().length;
    assert.equal(indent%4,0,line);
    if (/=>$|^\s*(?:if |for |else$)/.test(last)) assert.equal(indent,prior+4,line);
    else assert.ok(indent<=prior,line);
    const decl=line.match(/^(f_\w+)\(([^)]*)\)\s*=>/);
    if(decl) functions.add(decl[1]);
    for(const [,name] of code.matchAll(/\b(f_\w+)\(/g)) assert.ok(functions.has(name),name);
    last=line;
  }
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
  assert.deepEqual(live.match(/var symbols=str.split\("([^"]+)"/)[1].split(' '),FXD.pairs);
  assert.deepEqual(live.match(/var cc=str.split\("([^"]+)"/)[1].split(' '),FXD.currencies);
  assert.ok(live.includes('for pair in symbols'));
  assert.ok(live.includes('request.security(broker+":"+pair,"60",f_pack()'));
  assert.ok(live.includes('for j=0 to (advOK?5:2)'));
  assert.ok(live.includes('f_tally(a,b,j,digit-1)'));
  assert.ok(live.includes('f_counts(n,i*6+3)'));
  const vm=require('node:vm');
  const expr=name=>live.split('\n').find(l=>l.trim().startsWith(name+'=')).split('=').slice(1).join('=');
  const counts=Array(42).fill(0);
  const ctx=vm.createContext({int:Math.trunc,counts:{get:i=>counts[i],set:(i,n)=>counts[i]=n}});
  for(const name of ['f_add','f_tally']){
    const [sig,body]=live.split('\n').find(l=>l.startsWith(name+'(')).split('=>');
    vm.runInContext('function '+sig+'{'+body+'}',ctx);
  }
  const tally=vm.runInContext('(a,b,j,both)=>{const digits='+expr('digits')+', digit='+expr('digit')+'; f_tally(a,b,j,digit-1)}',ctx);
  for(const [i,pair] of FXD.pairs.entries()) {
    const a=FXD.currencies.indexOf(pair.slice(0,3)), b=FXD.currencies.indexOf(pair.slice(3));
    for(let j=0;j<6;j++)for(const vote of [-1,0,1]){
      counts.fill(0);
      const power=[2,1,0,5,4,3][j];
      const packed=111111+vote*10**power;
      for(let k=0;k<6;k++) tally(a,b,k,packed);
      const expected=Array(42).fill(0);
      expected[6*a+j]=vote===1?10:vote===-1?1:0;
      expected[6*b+j]=vote===1?1:vote===-1?10:0;
      assert.deepEqual(counts,expected,pair+' '+j);
    }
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

test('ADR14 uses completed native days and H1 projection leaves monthly and weekly votes unchanged',()=>{
  assert.match(live,/request\.security\(src,"1D",\[ta\.sma\(high-low,14\)\[1\],time,time_close\],lookahead=barmerge.lookahead_on/);
  assert.ok(live.includes('f_nextDay(i)=>f_final(counts.get(i*6),counts.get(i*6+1),counts.get(i*6+5))'));
  assert.ok(live.includes('exportRow+="|R1|"+adrText+"|"+driver+"|"+nextDir'));
  assert.ok(live.includes('table.clear(board,0,0,1,showAdv?19:10)'));
});

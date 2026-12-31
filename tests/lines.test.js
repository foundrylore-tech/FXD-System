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
  assert.ok(pine.includes('chartGap=basketOK?f_gap(baseScore,quoteScore):0'));
  assert.match(pine,/^basketOK=chartOK and allowed and clockOK and continuous and miss==0$/m);
  assert.match(pine,/^ready=visualOK and sameFeed$/m);
  assert.match(pine,/^showP=.*and basketOK$/m);
  assert.match(pine,/^drawOK=chartOK and allowed and clockOK$/m);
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
      assert.ok(draw.includes(`,${width},line.style_${style})`));
    }
  }
});

test('Only levels on the pullback side are highlighted and the zone is optional',()=>{
  assert.match(pine,/^px=chartCt==stamp\?px0:chartPrev\?px1:float\(na\)$/m);
  assert.match(pine,/^widthPips=input.float\(0,/m);
  assert.match(pine,/pip=syminfo.currency=="JPY"\?0.01:0.0001/);
  assert.match(pine,/pull=enabled and visualOK and not stale and \(\(chartGap>0 and v<px\) or \(chartGap<0 and v>px\)\)/);
  assert.match(pine,/pad=pull and radius>0\?radius:float\(na\)/);
  assert.match(pine,/^rightReach=input.int\(12,/m);
  assert.match(pine,/endX=bar_index\+rightReach/);
  assert.match(pine,/box.set_lefttop\(zone,start,y\+pad\),box.set_rightbottom\(zone,endX,y-pad\)/);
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

test('H1 selection uses matching close across mixed update timing, never a partial basket',()=>{
  const vm=require('node:vm');
  const expr=pine.split('\n').find(x=>x.startsWith('f_at(')).split('=>')[1];
  const at=vm.runInNewContext('(v,p,t,u,goal,preview)=>'+expr.replaceAll(' and ',' && ')
    .replace('not preview','!preview').replace('int(na)','null'));
  const h=3600000, close=20*h;
  assert.match(pine,/\[ct,pt\]=request\.security\(broker\+":EURUSD","60",\[time_close,time_close\[1\]\]/);
  assert.ok(pine.includes('both=f_at(v,p,t,u,stamp,live)'));
  assert.match(pine,/^stamp=prev\?pt:ct$/m);
  const aliases=[...pine.matchAll(/^\[([a-z]{2}1),.+\]=f_read\("([A-Z]+)"\)/gm)];
  const slots=pine.split('\n').find(l=>l.startsWith('slotVotes='));
  assert.deepEqual([...slots.matchAll(/f_missing\((\w+)\)/g)].map(m=>m[1]),aliases.map(x=>x[1]));
  assert.ok(pine.includes('miss=array.sum(slotVotes)'));
  const bars=FXD.pairs.map((_,i)=>i%2?[999,i,close+h,close]:[i,888,close,close-h]);
  assert.deepEqual(bars.map(row=>at(...row,close,false)),FXD.pairs.map((_,i)=>i));
  assert.equal(at(1,2,close-h,close-2*h,close,false),null);
  assert.equal(at(1,2,close+49*h,close,close,false),null);
  assert.equal(at(1,2,close+h,close,close,true),null);
  assert.equal(at(1,2,close+h,close,close+h,true),1);
  assert.equal(at(null,2,close,close-h,close,false),null);
});

test('Every chart pair reads its own basket scores across all FINAL values and thresholds',()=>{
  const vm=require('node:vm');
  const rows=pine.split('\n');
  const ctx=vm.createContext({math:Math,allowed:true,basketOK:true,syminfo:{},
    str:{substring:(s,a,b)=>s.substring(a,b)},minGap:5});
  for (const name of ['score','f_gap']) {
    const [sig,body]=rows.find(l=>l.startsWith(name+'(')).split('=>');
    vm.runInContext('function '+sig+'{return '+body.replaceAll(' and ',' && ')+'}',ctx);
  }
  const program=new vm.Script(rows.filter(l=>/^(baseCode|quoteCode|baseScore|quoteScore|chartGap)=/.test(l)).join('\n'));
  const finals=['i',...Array.from({length:13},(_,i)=>i-6)];
  for(const bit of [1,2,4]) for(const gap of [5,8,12]) for(const a of finals) for(const b of finals){
    const text=FXD.currencies.map((c,i)=>c+' '+((i&bit)?a:b)).join('\n');
    const scores=FXD.calculate('final',text,gap);
    ctx.minGap=gap;
    for (const [code,{value}] of Object.entries(scores.scores)) ctx['v'+code]=value==='i'?99:value;
    for(const pair of FXD.pairs) {
      ctx.syminfo.ticker=pair;
      program.runInContext(ctx);
      const hit=scores.shortlist.find(row=>row.symbol===pair);
      assert.equal(ctx.chartGap,hit?(hit.direction==='LONG'?hit.gap:-hit.gap):0,pair);
    }
  }
});

// Exercise the overlay's display predicates independently of TradingView's data transport.
function overlayState(overrides) {
  const vm=require('node:vm');
  const inputs={syminfo:{prefix:'FX',ticker:'GBPUSD'},broker:'OANDA',view:'Both',
    allowed:true,chartOK:true,clockOK:true,continuous:true,miss:0,px:1.27,
    stale:false,chartGap:-10,dh:1.28,wh:1.29,mh:1.30,onFlag:true,v:1.28,
    na:v=>v==null,...overrides};
  const lines=pine.split('\n');
  const expressions=lines.filter(l=>/^(sameFeed|src|basketOK|visualOK|ready|noBias|showBias|levelsOK|status|showS|showP|drawOK)=/.test(l));
  const level=lines.find(l=>l.startsWith('f_level('));
  expressions.push(level.match(/,(enabled=.*?),paint=/)[1]);
  vm.runInNewContext(expressions.join('\n').replaceAll(' and ',' && ').replaceAll(' or ',' || ').replaceAll('not ','!'),inputs);
  return inputs;
}

test('Mixed-feed charts retain selected-broker levels and tint without unlocking alerts',()=>{
  assert.ok(range.includes('request.security(src,tf,'));
  for (const [ticker,chartGap] of [['GBPUSD',-10],['NZDCAD',-7],['EURCAD',-9]]) {
    const s=overlayState({syminfo:{ticker,prefix:'FX'},chartGap});
    assert.equal(s.src,'OANDA:'+ticker);
    assert.equal(s.status,'OANDA');
    assert.ok(s.showP && s.enabled && s.pull && !s.ready);
  }
  assert.ok(overlayState({broker:'FX'}).ready);
  assert.equal(overlayState({mh:null}).levelsOK,false);
  assert.ok(overlayState({mh:null}).enabled);
  for (const patch of [{v:null},{clockOK:false},{allowed:false},{chartOK:false},{onFlag:false}])
    assert.equal(overlayState(patch).enabled,false);
  for (const patch of [{px:null},{stale:true},{miss:1}]) {
    const s=overlayState(patch);
    assert.ok(s.enabled && !s.pull);
  }
});

test('NO BIAS keeps both boards visible once synced, while WAIT still hides them',()=>{
  assert.match(pine,/biasText=showBias\?f_dir\(chartGap\)\+" "\+str.tostring\(math.abs\(chartGap\)\):noBias\?"NO BIAS":"-"/);
  assert.match(pine,/^table.cell\(board,1,0,status,tooltip=noBias\?skipText\+" \| "\+feedHint:feedHint/m);
  assert.match(pine,/^table.cell\(board,1,1,biasText,bgcolor=biasInk/m);
  assert.match(pine,/^f_col.*showP\?.*bgcolor=showP\?bg:clearBg/m);
  for (const view of ['Both','Scores','Pairs','Chart only']) {
    const s=overlayState({chartGap:0,view});
    assert.ok(s.noBias && s.enabled && !s.pull);
    assert.equal(s.showP,['Both','Pairs'].includes(view));
    assert.equal(s.showS,['Both','Scores'].includes(view));
    const sync=overlayState({chartGap:0,view,miss:1});
    assert.ok(!sync.noBias && !sync.showP && !sync.showS && sync.status==='WAIT');
    const active=overlayState({chartGap:6,view,v:1.26});
    assert.ok(active.pull && !active.noBias);
    assert.equal(active.showP,['Both','Pairs'].includes(view));
    assert.equal(active.showS,['Both','Scores'].includes(view));
  }
});

test('Six lines and their labels use the same right endpoint even for adjacent prices',()=>{
  assert.match(pine,/^endX=bar_index\+rightReach$/m);
  assert.ok(pine.includes('line.set_xy2(ln,endX,y)'));
  assert.ok(pine.includes('label.set_xy(lb,endX,mark?y:float(na))'));
  assert.ok(pine.includes('label.set_style(lb,f_style(v))'));
  assert.ok(pine.includes('label.set_text(lb,mark?f_tag(names,v):"")'));
  const vm=require('node:vm');
  const ctx=vm.createContext({
    useDay:true,useWeek:true,useMonth:true,nearGap:0.001,
    dh:1.5332,dl:1.528,wh:1.545,wl:1.5323,mh:1.55,ml:1.545,
    str:{trim:s=>s.trim(),startswith:(s,n)=>s.startsWith(n)},
    label:{style_label_upper_left:'upper',style_label_lower_left:'lower',style_label_left:'center'}
  });
  for (const name of ['f_near','f_neighbor','f_names','f_style']) {
    const [sig,body]=pine.split('\n').find(l=>l.startsWith(name+'(')).split('=>');
    const expr=body.replaceAll(' and ',' && ').replaceAll(' or ',' || ').replaceAll('not ','!');
    vm.runInContext('function '+sig+'{return ('+expr+')}',ctx);
  }
  assert.equal(ctx.f_style(ctx.dh),'lower');
  assert.equal(ctx.f_style(ctx.wl),'upper');
  assert.equal(ctx.f_style(ctx.dl),'center');
  const mark=pine.match(/,mark=(.*?),line.set_xy1/)[1].replaceAll(' and ',' && ');
  const visible=vm.runInContext('(names,n,tags,enabled)=>'+mark,ctx);
  const names=ctx.f_names(ctx.wh);
  assert.equal(names,'PWH PML');
  assert.ok(visible(names,'PWH','Name',true));
  assert.ok(!visible(names,'PML','Name',true));
  assert.ok(!visible(names,'PWH','Off',true));
  assert.ok(!visible(names,'PWH','Name',false));
  ctx.useWeek=false;
  assert.equal(ctx.f_names(ctx.ml),'PML');
  assert.equal(ctx.f_style(ctx.dh),'center');
});

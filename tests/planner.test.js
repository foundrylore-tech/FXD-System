'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
global.window = global;
global.__WAGFX_SHELL__ = true;
global.FXD = require('../js/fxd');
require('../js/risk');
require('../js/journal');
require('../js/planner');
require('../js/planner-ui');
const {plan,parseAlert,monitor} = FXDPlanner;
const sep = 'FXD2|OANDA|2024-09-20T14:00|EURUSD|5|+3,-3,0,+3,i,+1,-6|1.11695|1.11788|1.10686|1.11020|1.10020|1.12017|1.07774';
const jan = 'FXD2|OANDA|2025-01-20T11:00|EURUSD|5|-3,-4,0,-4,+5,-4,+5|1.02900|1.03308|1.02653|1.03548|1.01779|1.06300|1.03430';
const run = ({current,gap,symbol,prices})=>plan(current,gap,symbol,prices);

test('Two OANDA range tables and synthetic H1 closes select opposite directions',()=>{
  const p = run(parseAlert('EURUSD BUY\n'+sep));
  assert.deepEqual([p.direction,p.gap,p.entryName,p.entry,p.stop,p.target,p.sl,p.tp,p.rr],
    ['LONG',6,'PWH','1.11020','1.10636','1.11788',38.4,76.8,2]);
  const s = run(parseAlert(jan));
  assert.deepEqual([s.direction,s.entry,s.stop,s.target,s.sl,s.tp],['SHORT','1.03308','1.03635','1.02653',32.7,65.5]);
  assert.match(run({...parseAlert(jan),gap:6}).reason,/bias/);
});

test('Extend short targets, skip missing sides, ignore exact close and group identical levels',()=>{
  const sample = parseAlert(sep);
  const pick = prices=>run({...sample,prices});
  const p = pick([1.101,1.102,1.10,1.11,1.10,1.101,1.08]);
  assert.deepEqual([p.extended,p.targetName,p.rr,p.sl,p.entryName],[true,'PWH',3,33.3,'PDL']);
  const deeper=pick([1.101,1.102,1.10,1.10499,1.10,1.101,1.08]);
  assert.deepEqual([deeper.entryName,deeper.targetName,deeper.deeper,deeper.tp],['PML','PDH',true,220]);
  assert.match(pick([1.101,1.102,1.10,1.10499,1.10,1.101,1.10]).reason,/50/);
  assert.match(pick([1.08,1.102,1.10,1.11,1.10,1.101,1.08]).reason,/pullback/);
  assert.match(pick([1.3,1.102,1.10,1.11,1.10,1.101,1.08]).reason,/50/);
  assert.throws(()=>pick([1.101,1.09,1.10,1.11,1.10,1.101,1.08]),/below/);
});

test('Every tier boundary uses integer tenths and risk rounds down for JPY as well',()=>{
  for (const [units,ratio] of [[499,0],[500,2],[999,2],[1000,3],[1999,3],[2000,4],[2999,4],[3000,0],[3999,0],[4000,0]]) {
    for (const jpy of [false,true]) {
      const a = parseAlert(sep);
      const scale = jpy?1000:100000;
      if (jpy) {
        a.symbol='EURJPY';
        a.current.text=a.current.text.replace('JPY i','JPY -6');
      }
      const p=run({...a,prices:[120050,120000+units,120000,120000,120000,120000,120000].map(x=>x/scale)});
      if (!ratio) assert.match(p.reason,units===499?/50/:/300/);
      else {
        assert.equal(p.rr,ratio);
        assert.equal(p.sl,Math.floor(units/ratio)/10);
        assert.equal(p.tp,units/10);
        assert.ok(p.tp/p.sl+1e-9>=ratio);
      }
    }
  }
});

test('Invalid and malformed imports fail before persistence',()=>{
  for (const x of [sep+'|1',sep.replace('EURUSD','USDCHF'),sep.replace('+3','+7'),
    sep.replace('1.11695','-1'),sep.replace('1.11788','1.00000'),sep.replace('|5|','|1|'),
    sep.replace('2024','2099'),sep.replace('1.11788','1.117881'),sep.replace('OANDA','<svg>')])
    assert.throws(()=>parseAlert(x));
});

test('Pending watch distinguishes loss of bias, flip, feed and time changes',()=>{
  const p = run(parseAlert(sep));
  const t = {...p,status:'Pending',plan:p};
  const m = {info:{feed:'OANDA'},stamp:p.stamp,shortlist:[p],plannerSources:{EURUSD:p.source}};
  assert.match(monitor(t,{...m,plannerSources:{EURUSD:'changed'}},p.stamp),/updated Planner/);
  assert.equal(monitor(t,m,p.stamp),'Bias matches');
  assert.match(monitor(t,m,p.stamp+3600000),/stale/);
  assert.match(monitor(t,{...m,info:{feed:'FX'}}),/feed/);
  assert.match(monitor(t,{...m,shortlist:[]},p.stamp),/removed/);
  assert.match(monitor(t,{...m,shortlist:[run(parseAlert(jan))]},p.stamp),/flipped/);
  assert.equal(monitor({...t,status:'Open'},m,p.stamp),'');
});

test('Manual chart exports an FXD2 snapshot without a trade recommendation',()=>{
  const pine=fs.readFileSync(require.resolve('../pinescript/fxd_bias_lines.pine'),'utf8');
  assert.ok(pine.includes('var cc=str.split("AUD CAD EUR GBP JPY NZD USD"," ")'));
  assert.match(pine,/for i=0 to 6[\s\S]*?values.push\(f_fin\(value\)\)/);
  assert.ok(pine.includes('scores=values.join(",")'));
  const line=pine.split('\n').find(l=>l.startsWith('exportRow='));
  assert.match(line,/^exportRow="FXD2\|"\+broker.*syminfo.ticker.*str.tostring\(minGap\).*scores/);
  assert.deepEqual([...line.matchAll(/fmt\((\w+)\)/g)].map(m=>m[1]),['px','dh','dl','wh','wl','mh','ml']);
  assert.match(pine,/canExport=.*ready and not stale and levelsOK and prev and barstate.isrealtime and timeframe.period=="60"/);
  assert.match(pine,/if canExport\s+if showAdv and showBias and adrOK and advOK\s+exportRow\+=.*\s+alert\(exportRow,alert.freq_all\)\s+lastExport:=stamp/);
});

function setupPlanner(t) {
  const guard=setupGuard(t);
  const {risk,ui,controls}=guard;
  let planner;
  const timer=global.setInterval;
  global.setInterval=()=>0;
  try { planner=FXDPlanner.mount(ui,p=>assert.ok(risk.applyPlan(p))); }
  finally { global.setInterval=timer; }
  const get=s=>controls.get('#plan-'+s);
  const paste=s=>{get('alert').value=s;get('import').onclick();assert.equal(get('error').textContent,'');};
  return {...guard,get,paste,planner};
}

test('Paste → plan → guarded size → pending → journal → revised bias',t=>{
  const {risk,get,paste,values,change,act}=setupPlanner(t);
  paste(sep);
  assert.equal(get('apply').hidden,true);
  const at=new Date(Date.now()+28800000).toISOString().slice(0,13)+':00';
  paste(sep.replace('2024-09-20T14:00',at));
  assert.equal(get('apply').hidden,false);
  get('apply').onclick();
  assert.equal(risk.evaluate().plan.entry,'1.11020');
  change('balance','1000');change('adr','140');change('traveled','20');
  assert.equal(risk.evaluate().lot.rounded,0.01);
  change('riskPct','0.4');
  assert.equal(risk.evaluate().lot.rounded,0);
  act('add');
  assert.equal(WagFXRisk.Store.trades().list.length,0);
  change('riskPct','1');
  const other={id:'other',symbol:'AUDJPY',direction:'LONG',riskPct:1.8,status:'Open'};
  WagFXRisk.Store.saveTrades([other]);risk.refresh();
  assert.equal(risk.evaluate().gates.find(x=>x.id==='aggregate').status,'FAIL');
  act('add');
  assert.equal(WagFXRisk.Store.trades().list.length,1);
  WagFXRisk.Store.saveTrades([]);risk.refresh();
  change('traveled','140');
  assert.equal(risk.evaluate().verdict,'CAUTION');
  act('add');act('add');act('journal');
  const trades=WagFXRisk.Store.trades().list;
  assert.equal(trades.length,1);
  assert.equal(trades[0].plan.entry,'1.11020');
  const raw=JSON.parse(values.get('wagfx_journal_v1'))[0];
  const item=WagFXJournal.Trade.normalize(raw,0);
  assert.equal(raw.plan.target,'1.11788');
  assert.deepEqual([item.entry,item.sl,item.tp,item.mode],[1.1102,1.10636,1.11788,'Demo Forward Test']);
  assert.ok(Math.abs(item.dollarRisk-4.04)<1e-8);
  paste(jan.replace('2025-01-20T11:00',at));
  assert.equal(risk.evaluate().plan,null);
  assert.match(monitor(trades[0],WagFXRisk.Store.matrix()),/flipped/);
});

test('Lot ceiling uses full $1,000 increments and never increases a smaller risk size', () => {
  const lots = (balance, stop=40) => WagFXRisk.Calc.lots(balance, 1, stop, 10).rounded;
  assert.equal(lots(999.99), 0);
  assert.equal(lots(1000), 0.01);
  assert.equal(lots(5999.99), 0.05);
  assert.equal(lots(6000), 0.06);
  assert.equal(lots(6999.99), 0.06);
  assert.equal(lots(6000, 150), 0.04);
});

function setupGuard(t) {
  const values = new Map();
  const listeners={};
  global.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  global.addEventListener=(type,fn)=>(listeners[type]??=[]).push(fn);
  global.dispatchEvent=e=>listeners[e.type]?.forEach(fn=>fn());
  global.confirm=()=>true;
  global.Option=class {};
  global.document={createElement:()=>({append(){}})};
  const controls = new Map();
  function mock(){
    return {
      set innerHTML(html) {
        for (const [,id] of html.matchAll(/id="(plan-[^"]+)"/g))
          controls.set('#'+id,{value:'',append(){},replaceChildren(){}});
        for(const [,attr,val] of html.matchAll(/data-(role|k|act)="([^"]+)"/g))
          controls.set('[data-'+attr+'='+val+']',{dataset:{[attr]:val},style:{},options:[{}]});
      },
      addEventListener(k,fn){this[k]=fn;},
      querySelector:s=>controls.get(s.replaceAll('"','')),
      querySelectorAll:s=>s==='[data-k]'?[...controls.values()].filter(x=>x.dataset?.k):[]
    };
  }
  const guard=mock(), ui=mock();
  const risk=WagFXRisk.mount(guard);
  t.after(()=>risk.destroy());
  const change=(k,value)=>guard.input({target:{dataset:{k},value}});
  const act=act=>guard.click({target:{closest:()=>({dataset:{act}})}});
  return {risk,ui,controls,values,change,act,guard};
}

test('Manual Risk Guard caps the journal and treats exhausted ADR as a warning', t => {
  const {risk,change,act,values,controls} = setupGuard(t);
  const gate = id => risk.evaluate().gates.find(g => g.id === id).status;
  const at = new Date(Date.now()+28800000).toISOString().slice(0,13)+':00';
  const {current,gap} = parseAlert(sep.replace('2024-09-20T14:00',at));
  values.set(FXD.key,JSON.stringify({v:1,current,source:'fxd',gap,previous:null}));
  risk.refresh();
  for (const [k,v] of Object.entries({balance:6000,riskPct:1,sl:40,tp:100,adr:100,traveled:50,friction:2}))
    change(k,String(v));
  assert.equal(risk.evaluate().plan,undefined);
  assert.equal(risk.evaluate().lot.rounded,0.06);
  assert.equal(risk.evaluate().lot.micro,6);
  assert.equal(gate('adr'),'WARN');
  assert.equal(gate('rr'),'FAIL'); // 100/40 is below 3, independently of ADR.
  assert.equal(risk.evaluate().verdict,'FAIL');
  change('sl','30');
  assert.equal(risk.evaluate().verdict,'CAUTION');
  change('traveled','100');
  assert.equal(gate('adr'),'WARN');
  change('traveled','');
  assert.equal(gate('adr'),'WAIT');
  change('traveled','0');change('tp','70');
  assert.equal(gate('adr'),'PASS');
  change('tp','80');change('sl','40');
  act('journal');
  const row=JSON.parse(values.get('wagfx_journal_v1'))[0];
  assert.equal(row.lots,0.06);
  assert.ok(Math.abs(row.dollarRisk-25.20)<1e-8);
  change('sl','100');
  assert.equal(risk.evaluate().lot.rounded,0.05); // friction is part of sizing
  change('balance','999');
  assert.equal(gate('lot'),'FAIL');
  assert.equal(controls.get('[data-act=journal]').disabled,true);
  change('sl','0');
  assert.equal(risk.evaluate().lot,null);
});

test('A FAIL setup needs a second tap before it is recorded', t => {
  const {risk,change,act,values,controls} = setupGuard(t);
  for (const [k,v] of Object.entries({balance:6000,riskPct:1,sl:40,tp:40,friction:2})) change(k,String(v));
  assert.equal(risk.evaluate().verdict,'FAIL'); // TP is below the 50-pip floor.
  const rows = key => JSON.parse(values.get(key) ?? '[]').length;
  for (const [action,key] of [['add','wagfx_exposure_v1'],['journal','wagfx_journal_v1']]) {
    act(action);
    assert.equal(rows(key),0);
    assert.match(controls.get('[data-role=msg]').textContent,/^FAIL/);
    change('sl','30'); // Editing the setup cancels the armed confirmation.
    act(action);
    assert.equal(rows(key),0);
    act(action);
    assert.equal(rows(key),1);
    change('sl','40');
  }
});

test('Exposure counts saved tickets without including the unsaved draft', t => {
  const {risk,controls} = setupGuard(t);
  const tracked = () => controls.get('[data-role=tracked]').textContent;
  const rows=FXD.pairs.slice(0,7).map((symbol,id)=>({id,symbol,riskPct:0.2,direction:'SHORT',status:'Pending'}));
  WagFXRisk.Store.saveTrades(rows);
  risk.refresh();
  assert.match(tracked(), /7 pending · 0 open at risk · 1.4%/);
  rows[0].status='Open';
  rows[1].status='Positive-SL-Risk-Free';
  WagFXRisk.Store.saveTrades(rows);
  risk.refresh();
  assert.match(tracked(), /5 pending · 1 open at risk · 1.2%/);
});

function orderManager(t) {
  const {guard,values,controls,change,act,risk} = setupGuard(t);
  const role = key=>controls.get('[data-role='+key+']');
  const list = ()=>WagFXRisk.Store.trades().list;
  const select = (key,value)=>{
    role(key).value=value;
    guard.change({target:role(key)});
  };
  function add(symbol, risk, status='Pending', unit='usd', existing=false) {
    for (const [key,value] of Object.entries({qpair:symbol,qside:'SHORT',qstatus:status,qunit:unit,qamount:String(risk)}))
      role(key).value=value;
    role('existing').checked=existing;
    act('quick');
  }
  function update(symbol,next) {
    const row=list().find(t=>t.symbol===symbol);
    const dataset={ticket:row.id,from:row.status,next};
    assert.ok(role('trades').innerHTML.includes('data-ticket="'+row.id+'" data-from="'+row.status+'" data-next="'+next+'"'));
    guard.click({target:{closest:()=>({dataset})}});
  }
  change('balance','6000');
  return {add,update,list,select,role,change,values,risk,act,guard,controls};
}

test('Strict defaults to combined 2%, excludes watchlist and blocks an over-budget promotion', t=>{
  const {add,role,list,update,select,risk} = orderManager(t);
  assert.equal(role('mode').value,'strict');
  add('AUDUSD',30);
  add('EURJPY',0.7,'Open','pct');
  add('NZDCAD',48);
  add('GBPCHF',10);
  add('GBPUSD',0.01);
  assert.match(role('bookmsg').textContent,/Exceeds 2%/);
  assert.equal(list().length,3);
  add('GBPUSD',30,'Watchlist');
  update('GBPUSD','Pending');
  assert.equal(list()[3].status,'Watchlist');
  assert.match(role('tracked').textContent,/2 pending · 1 open at risk · 2%/);
  select('mode','coach');
  update('GBPUSD','Pending');
  assert.equal(list()[3].status,'Pending');
  risk.refresh();
  assert.equal(role('mode').value,'coach');
  assert.match(role('warnings').innerHTML,/exceeds 2%/);
});

test('Coach demo, $6,000 account: first fills, overlap, remaining budget, refusal and confirmation', t=>{
  const {add,role,list,update,select,risk} = orderManager(t);
  select('mode','coach');
  for (const [pair,amount] of [['AUDUSD',30],['EURJPY',42],['AUDCAD',24],['GBPUSD',48],['NZDCAD',42]]) add(pair,amount);
  update('AUDUSD','Open');
  assert.match(role('trades').innerHTML,/Also short AUD/);
  update('EURJPY','Open');
  for (const amount of ['72.00','114.00','48.00','186.00']) assert.ok(role('summary').innerHTML.includes('$'+amount));
  assert.equal(list().length,5);
  add('GBPNZD',49);
  assert.equal(list().length,5);
  update('GBPUSD','Open');
  assert.match(role('warnings').innerHTML,/reached 2%.*AUDCAD, NZDCAD/);
  assert.equal(list().filter(x=>x.status==='Pending').length,2);
  global.confirm=()=>false;
  update('AUDCAD','Cancelled');
  assert.equal(list()[2].status,'Pending');
  global.confirm=()=>true;
  update('AUDCAD','Cancelled');
  update('NZDCAD','Cancelled');
  risk.refresh();
  assert.match(role('tracked').textContent,/0 pending · 3 open at risk · 2%/);
  assert.equal(role('pasttitle').textContent,'History (2)');
  assert.match(role('past').innerHTML,/AUDCAD/);
  assert.equal(WagFXRisk.Calc.exposure(list(),6000).CAD.long,0);
});

test('Same-side review, headroom and a real overfill stay visible until confirmed exit', t=>{
  const {add,role,select,update,list,change,act} = orderManager(t);
  select('mode','coach');
  add('EURUSD',72);
  add('GBPJPY',54);
  update('EURUSD','Open');
  assert.match(role('trades').innerHTML,/Above remaining risk/);
  update('GBPJPY','Open');
  assert.match(role('warnings').innerHTML,/over 2%/);
  update('EURUSD','Positive-SL-Risk-Free');
  assert.match(role('tracked').textContent,/0.9%/);
  update('EURUSD','Open');
  assert.match(role('tracked').textContent,/2.1%/);
  update('GBPJPY','Closed');
  change('balance','3000');
  assert.match(role('tracked').textContent,/2.4%/);
  assert.equal(list()[0].riskUSD,72);
  update('EURUSD','edit');
  role('qamount').value='24';
  act('quick');
  assert.match(role('tracked').textContent,/0.8%/);
  assert.equal(list()[1].status,'Closed');
});

test('Duplicate pending and currency limits need explicit broker confirmation to reconcile', t=>{
  const {add,role,list,select} = orderManager(t);
  add('AUDUSD',60,'Open');
  add('AUDCAD',36);
  assert.match(role('bookmsg').textContent,/currency cap/);
  select('mode','coach');
  add('AUDCAD',36);
  assert.equal(list().length,1);
  add('EURJPY',12);
  add('EURJPY',12);
  assert.match(role('bookmsg').textContent,/already logged/);
  assert.equal(list().length,2);
  global.confirm=()=>false;
  add('AUDCAD',36,'Pending','usd',true);
  assert.equal(list().length,2);
  global.confirm=()=>true;
  add('AUDCAD',36,'Pending','usd',true);
  assert.match(role('warnings').innerHTML,/short AUD/);
  assert.equal(list().length,3);
});

test('Quick log rejects invalid values and failed writes leave exposure untouched', t=>{
  const {add,role,list,values,update} = orderManager(t);
  for (const v of [0,-1,Infinity,'bad','']) add('AUDUSD',v);
  assert.equal(list().length,0);
  add('NZDUSD',20);
  global.localStorage.setItem=()=>{throw Error('Quota')};
  update('NZDUSD','Cancelled');
  assert.match(role('bookmsg').textContent,/not saved/);
  assert.equal(list()[0].status,'Pending');
  values.set('wagfx_exposure_v1','bad');
  add('NZDUSD',20);
  assert.equal(values.get('wagfx_exposure_v1'),'bad');
  assert.match(role('warnings').innerHTML,/Cannot read/);
});

test('Trade setup reserves the real risk of the capped lot, costs included', t=>{
  const {role,change,act,list} = orderManager(t);
  for (const [k,v] of Object.entries({riskPct:1,sl:40,friction:2,tp:80})) change(k,String(v));
  act('add');
  const row=list()[0];
  assert.equal(row.lots,0.06);
  assert.ok(Math.abs(row.riskUSD-25.2)<1e-9); // not the 1% ($60) typed as the max
  assert.ok(Math.abs(row.stopUSD-25.2)<1e-9);
  assert.match(role('summary').innerHTML,/25\.20 pending/);
  assert.match(role('tracked').textContent,/0\.42% combined/);
});

test('A blank SL follows the TP and ADR may be left out', t => {
  const {risk,change,act,values,controls} = setupGuard(t);
  for (const [k,v] of Object.entries({balance:6000,riskPct:1,friction:2})) change(k,String(v));
  for (const [tp,sl] of [[80,40],[150,50],[240,60]]) {
    change('tp',String(tp));
    assert.equal(risk.evaluate().v.sl,sl);
    assert.equal(controls.get('[data-k=sl]').placeholder,String(sl));
  }
  change('tp','40');
  assert.equal(risk.evaluate().autoSl,null);
  change('tp','150');
  assert.equal(risk.evaluate().gates.some(g=>g.id==='adr'),false);
  act('journal');
  assert.equal(JSON.parse(values.get('wagfx_journal_v1'))[0].slPips,50);
  for (const n of ['300','399.9','450']) {
    change('tp',n);
    assert.equal(risk.evaluate().autoSl,null);
    assert.match(risk.evaluate().gates.find(g=>g.id==='rr').text,/300 pips/);
  }
});

test('Edit opens Quick add, updates the same record and cancels without modifying risk', t=>{
  const {add,update,role,act,list,controls} = orderManager(t);
  add('AUDUSD',0.6,'Pending','pct');
  const before=list()[0];
  let scrolled=0;
  role('quick').scrollIntoView=()=>scrolled++;
  const save=controls.get('[data-act=quick]');
  update('AUDUSD','edit');
  assert.equal(scrolled,1);
  assert.equal(role('quick').open,true);
  assert.equal(save.textContent,'Save changes');
  assert.deepEqual(['qpair','qside','qamount','qunit','qstatus'].map(k=>role(k).value),
    ['AUDUSD','SHORT','0.6','pct','Pending']);
  role('qamount').value='1.1';
  act('cancel-edit');
  assert.equal(save.textContent,'Save order');
  assert.deepEqual(list(),[before]);
  update('AUDUSD','edit');
  role('qpair').value='EURJPY';
  role('qside').value='LONG';
  role('qunit').value='usd';
  role('qamount').value='45';
  role('qstatus').value='Open';
  act('quick');
  assert.equal(list().length,1);
  const after=list()[0];
  assert.deepEqual([after.id,after.createdAt],[before.id,before.createdAt]);
  assert.deepEqual([after.symbol,after.direction,after.pair,after.riskUSD,after.riskPct,after.status],
    ['EURJPY','LONG','EUR/JPY',45,0.75,'Open']);
  assert.ok(after.filledAt);
  assert.equal(role('quick').open,false);
  assert.equal(save.textContent,'Save order');
});

test('Edit checks limits without double-counting itself and cannot overwrite newer records',t=>{
  const {add,update,role,act,list,values} = orderManager(t);
  add('EURUSD',50);
  add('GBPJPY',60);
  update('EURUSD','edit');
  role('qamount').value='61';
  act('quick');
  assert.match(role('bookmsg').textContent,/Exceeds 2%/);
  assert.equal(list()[0].riskUSD,50);
  role('qamount').value='60';
  act('quick');
  assert.equal(list()[0].riskUSD,60);
  update('EURUSD','edit');
  role('qpair').value='GBPJPY';
  act('quick');
  assert.match(role('bookmsg').textContent,/already logged/);
  const rows=list();
  rows[0].status='Open';
  values.set('wagfx_exposure_v1',JSON.stringify(rows));
  act('quick');
  assert.match(role('bookmsg').textContent,/changed/);
  assert.deepEqual(list(),rows);
});

test('History delete is confirmed, scoped to one ID and never available on active tickets',t=>{
  const {add,update,role,list,guard,values} = orderManager(t);
  add('AUDUSD',30);
  update('AUDUSD','Cancelled');
  add('AUDUSD',45,'Open');
  add('EURJPY',20,'Open');
  update('EURJPY','Closed');
  add('NZDCAD',25,'Watchlist');
  update('NZDCAD','Archived');
  const rows=list();
  const remove=row=>guard.click({target:{closest:()=>({dataset:{ticket:row.id,from:row.status,next:'delete'}})}});
  values.set('wagfx_journal_v1','[{"id":"preserve"}]');
  assert.equal(role('past').innerHTML.match(/>Delete</g).length,3);
  assert.doesNotMatch(role('trades').innerHTML,/>Delete</);
  global.confirm=()=>false;
  remove(rows[0]);
  assert.deepEqual(list(),rows);
  global.confirm=()=>true;
  remove(rows[1]);
  assert.deepEqual(list(),rows);
  for (const i of [0,2,3]) remove(rows[i]);
  assert.deepEqual(list(),[rows[1]]);
  assert.equal(role('pasttitle').textContent,'History (0)');
  assert.match(role('tracked').textContent,/0.75% combined/);
  assert.equal(values.get('wagfx_journal_v1'),'[{"id":"preserve"}]');
});

test('All 21 pair hints follow the saved FXD snapshot and show exclusions',t=>{
  const {risk,values,select,role}=orderManager(t);
  const {current,gap}=parseAlert(sep);
  values.set(FXD.key,JSON.stringify({v:1,current,source:'fxd',gap,previous:null}));
  risk.refresh();
  const {shortlist,excluded}=FXD.evaluate(current,gap);
  for(const row of [...shortlist,...excluded]){
    select('qpair',row.symbol);
    const hint=role('qbias').textContent;
    assert.ok(hint.includes(row.symbol));
    assert.ok(hint.includes(row.reason || (row.direction==='LONG'?'BUY ':'SELL ')+row.gap));
  }
});

test('Planner keeps an excluded symbol visible instead of switching to an unrelated bias',t=>{
  const {ui,controls,values}=setupGuard(t);
  const timer=global.setInterval;
  global.setInterval=()=>0;
  let planner;
  try { planner=FXDPlanner.mount(ui,()=>assert.fail('No handoff for excluded pair')); }
  finally { global.setInterval=timer; }
  const {current,gap}=parseAlert(sep);
  values.set(FXD.key,JSON.stringify({v:1,current,source:'fxd',gap,previous:null}));
  const get=id=>controls.get('#plan-'+id);
  planner.refresh('EURUSD');
  get('p0').value='1.11695';
  planner.refresh('AUDCAD');
  assert.equal(get('pair').value,'AUDCAD');
  assert.equal(get('p0').disabled,true);
  assert.equal(get('p0').value,'');
  assert.equal(get('apply').hidden,true);
  planner.refresh();
  assert.equal(get('pair').value,'AUDCAD');
  planner.refresh('AUDUSD');
  assert.equal(get('p0').disabled,false);
  assert.equal(get('pair').value,'AUDUSD');
});

test('Optional R1 export is backward compatible and ADV veto is H1-only above ADR14',()=>{
  const row=parseAlert(sep+'|R1|100.50|H1|OFF');
  const build=(options)=>plan(row.current,row.gap,row.symbol,row.prices,options);
  const p=build(row.options);
  assert.deepEqual([p.route,p.oneR,p.skip],[144.3,'1.11404',true]);
  assert.equal(build({}).skip,false);
  assert.equal(build({...row.options,adr:144.3}).skip,false);
  for(const driver of ['H4','D1']) assert.equal(build({...row.options,driver}).skip,false);
  assert.equal(build({...row.options,projection:'BUY'}).skip,false);
  assert.equal(build({...row.options,projection:'SELL'}).skip,true);
  for(const suffix of ['R1|0|H1|BUY','R1|100|H2|OFF','R1|10.3|H1|OTHER','R2|40|D1|SELL'])
    assert.throws(()=>parseAlert(sep+'|'+suffix));
  assert.deepEqual(parseAlert(jan).options,{});
});

test('Retry requires a strictly deeper level. SELL fallback mirrors BUY',()=>{
  const r=parseAlert(jan);
  const p=plan(r.current,r.gap,r.symbol,r.prices,{previous:'1.03308'});
  assert.equal(p.entry,'1.03430');
  assert.equal(p.oneR,'1.03042');
  assert.match(plan(r.current,r.gap,r.symbol,r.prices,{previous:'1.07000'}).reason,/pullback/);
  const d=plan(r.current,r.gap,r.symbol,[1.101,1.102,1.10,1.102,1.10,1.11,1.10]);
  assert.deepEqual([d.entryName,d.tp,d.deeper],['PMH',100,true]);
});

test('Stale, missing and wrong-feed scores must never instruct cancellation',()=>{
  const p=run(parseAlert(sep)), t={...p,status:'Pending',plan:p};
  const m={info:{feed:'OANDA'},stamp:p.stamp,shortlist:[]};
  for (const ctx of [{}, {...m,info:{feed:'FX'}}, {...m,stamp:p.stamp-3600000}])
    assert.doesNotMatch(monitor(t,ctx,p.stamp),/cancel/);
  assert.match(monitor(t,m,p.stamp+3600000),/stale/);
  assert.match(monitor(t,m,p.stamp),/cancel at broker/);
  assert.match(monitor({...t,status:'Open'},m,p.stamp),/review exit/);
});

test('Rulebook weeks roll on Monday PH. Protected and opposite-side currency conflicts count',()=>{
  const {Book}=WagFXRisk;
  const now=Date.parse('2026-12-27T16:00Z');
  const prefs={lossWeek:'2026-12-28',lossPct:'3.99'};
  const draft={symbol:'USDJPY',direction:'SHORT',retry:true};
  const m={info:{feed:'OANDA'},stamp:now,shortlist:[draft]};
  const check=rows=>Book.rulebook(rows,draft,prefs,m,now);
  assert.match(Book.weekly(prefs,now-1),/Update/);
  assert.equal(check([]),'');
  for(const status of ['Open','Positive-SL-Risk-Free','Pending'])
    assert.match(check([{symbol:'EURUSD',direction:'SHORT',status}]),/USD/);
  const old={...draft,status:'Closed',createdAt:new Date(now-1000).toISOString()};
  assert.equal(check([old]),'');
  assert.match(check([{...old,filledAt:new Date(now).toISOString()}]),/Re-entry/);
  assert.match(Book.weekly({...prefs,lossPct:4},now),/4%/);
  assert.match(Book.weekly({...prefs,lossPct:''},now),/Update/);
});

test('Rulebook demo blocks overlaps, reconciles actual fills, and pauses retries after a close',t=>{
  const {add,select,role,change,values,risk,list,update}=orderManager(t);
  const at=new Date(Date.now()+28800000).toISOString().slice(0,13)+':00';
  const {current,gap}=parseAlert(jan.replace('2025-01-20T11:00',at));
  values.set(FXD.key,JSON.stringify({v:1,current,gap,previous:null,source:'fxd'}));
  risk.refresh();
  select('mode','rulebook');
  add('EURUSD',24);
  assert.equal(list().length,0);
  change('lossPct','4');
  add('EURUSD',24);
  assert.equal(list().length,0);
  change('lossPct','0');
  role('retry').checked=true;
  add('EURUSD',24);
  assert.equal(list()[0].retry,true);
  add('AUDUSD',20);
  assert.equal(list().length,1);
  update('EURUSD','Open');
  update('EURUSD','Closed');
  assert.match(role('warnings').innerHTML,/Update closed loss/);
  change('lossPct','1');
  role('retry').checked=true;
  add('EURUSD',20);
  assert.match(role('bookmsg').textContent,/Re-entry/);
  assert.equal(list().length,1);
  add('EURUSD',20,'Open','usd',true);
  assert.equal(list().length,2);
});

const thisHour = () => sep.replace('2024-09-20T14:00',new Date(Date.now()+28800000).toISOString().slice(0,13)+':00');

test('Same-close SKIP invalidates handoff only for the updated pair',t=>{
  const {risk,get,paste,change,act,values}=setupPlanner(t);
  const line=thisHour();
  change('balance','6000');
  paste(line+'|R1|100.00|H1|BUY');
  get('apply').onclick();
  const first=risk.evaluate().plan;
  assert.ok(first);
  paste(line+'|R1|100|H1|BUY');
  paste(line.replace('EURUSD','GBPUSD'));
  assert.ok(risk.evaluate().plan);
  paste(line+'|R1|100.00|H1|OFF');
  assert.equal(get('apply').hidden,true);
  assert.equal(risk.evaluate().plan,null);
  assert.equal(risk.applyPlan(first),false);
  act('add'); act('add'); act('journal');
  assert.equal(WagFXRisk.Store.trades().list.length,0);
  assert.ok(!values.has('wagfx_journal_v1'));
  paste(line+'|R1|101|H1|BUY');
  assert.equal(risk.evaluate().plan,null);
  get('apply').onclick();
  assert.ok(risk.evaluate().plan);
  paste(line.replace('1.11695','1.11694')+'|R1|101|H1|BUY');
  assert.equal(risk.evaluate().plan,null);
});

test('Rulebook weekly re-entry stays blocked after restoring the manual setup',t=>{
  const {guard,select,change,role,risk,act,list,values}=orderManager(t);
  const {current,gap}=parseAlert(thisHour());
  values.set(FXD.key,JSON.stringify({v:1,current,gap,previous:null,source:'fxd'}));
  WagFXRisk.Store.saveTrades([{id:'earlier',symbol:'EURUSD',direction:'LONG',status:'Closed',
    createdAt:new Date().toISOString(),riskPct:0.4,retry:true}]);
  risk.refresh();
  select('mode','rulebook');
  change('lossPct','0.4'); change('tp','80'); change('sl','40');
  assert.equal(risk.evaluate().gates.find(g=>g.id==='rules').status,'PASS');
  role('setupRetry').checked=true;
  guard.change({target:role('setupRetry')});
  const restored=WagFXRisk.mount(guard);
  t.after(()=>restored.destroy());
  assert.equal(role('setupRetry').checked,true);
  assert.match(restored.evaluate().gates.find(g=>g.id==='rules').text,/Re-entry already used/);
  act('add'); act('add');
  assert.equal(list().length,1);
  role('setupRetry').checked=false;
  guard.change({target:role('setupRetry')});
  change('orderType','MANUAL');
  assert.equal(role('setupRetry').disabled,true);
  assert.match(restored.evaluate().gates.find(g=>g.id==='rules').text,/Re-entry already used/);
  change('orderType','LIMIT');
  role('setupRetry').checked=true;
  guard.change({target:role('setupRetry')});
  change('symbol','GBPUSD');
  assert.equal(role('setupRetry').checked,false);
});

test('Journal keeps saved exposure costs when friction changes, including after reload',t=>{
  const {risk,guard,get,paste,act,values,change}=setupPlanner(t);
  change('balance','6000'); change('friction','2');
  paste(thisHour());
  get('apply').onclick();
  act('add');
  const [ticket]=WagFXRisk.Store.trades().list;
  assert.equal(ticket.riskUSD.toFixed(2),'24.24');
  change('friction','10');
  assert.equal(risk.evaluate().lotUSD.toFixed(2),'29.04');
  const restored=WagFXRisk.mount(guard);
  t.after(()=>restored.destroy());
  assert.equal(restored.evaluate().changed,true);
  act('journal'); change('friction','5'); act('journal');
  const rows=JSON.parse(values.get('wagfx_journal_v1'));
  assert.equal(rows.length,1);
  assert.equal(rows[0].exposureId,ticket.id);
  assert.equal(rows[0].dollarRisk,ticket.riskUSD);
  assert.equal(rows[0].lots,0.06);
  assert.equal(rows[0].frictionPips,2);
  assert.equal(rows[0].netRR,ticket.sizing.netRR);
});

test('Planner budget reflects Rulebook weekly pause and other modes',t=>{
  const {planner,get,guard,controls,change}=setupPlanner(t);
  const mode=controls.get('[data-role=mode]');
  change('balance','6000');
  for (const [value,label] of [['strict','Strict'],['coach','Coach demo'],['rulebook','Rulebook']]) {
    mode.value=value;
    guard.change({target:mode});
    planner.refresh();
    assert.ok(get('budget').textContent.startsWith(label));
  }
  change('lossPct','4'); planner.refresh();
  assert.match(get('budget').textContent,/Weekly stop/);
  change('lossPct','0'); planner.refresh();
  assert.doesNotMatch(get('budget').textContent,/Weekly stop/);
});

test('Older tickets without saved sizing cannot send a changed estimate to Journal',t=>{
  const {risk,get,paste,act,values,change}=setupPlanner(t);
  change('balance','6000');
  paste(thisHour());
  get('apply').onclick();
  act('add');
  const [ticket]=WagFXRisk.Store.trades().list;
  delete ticket.sizing;
  WagFXRisk.Store.saveTrades([ticket]);
  risk.refresh();
  change('friction','10'); act('journal');
  assert.ok(!values.has('wagfx_journal_v1'));
  change('friction','2'); act('journal');
  assert.equal(JSON.parse(values.get('wagfx_journal_v1'))[0].dollarRisk,ticket.riskUSD);
});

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
  assert.match(pick([1.101,1.102,1.10,1.10499,1.10,1.101,1.08]).reason,/50/);
  assert.match(pick([1.08,1.102,1.10,1.11,1.10,1.101,1.08]).reason,/pullback/);
  assert.match(pick([1.3,1.102,1.10,1.11,1.10,1.101,1.08]).reason,/50/);
  assert.throws(()=>pick([1.101,1.09,1.10,1.11,1.10,1.101,1.08]),/below/);
});

test('Every tier boundary uses integer tenths and risk rounds down for JPY as well',()=>{
  for (const [units,ratio] of [[499,0],[500,2],[999,2],[1000,3],[1999,3],[2000,4],[2999,4],[3000,5],[3999,5],[4000,0]]) {
    for (const jpy of [false,true]) {
      const a = parseAlert(sep);
      const scale = jpy?1000:100000;
      if (jpy) {
        a.symbol='EURJPY';
        a.current.text=a.current.text.replace('JPY i','JPY -6');
      }
      const p=run({...a,prices:[120050,120000+units,120000,119900,119800,119900,119800].map(x=>x/scale)});
      if (!ratio) assert.match(p.reason,units===499?/50/:/400/);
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
  const m = {info:{feed:'OANDA'},stamp:p.stamp,shortlist:[p]};
  assert.equal(monitor(t,m,p.stamp),'Bias matches');
  assert.match(monitor(t,m,p.stamp+3600000),/stale/);
  assert.match(monitor(t,{...m,info:{feed:'FX'}}),/feed/);
  assert.match(monitor(t,{...m,shortlist:[]}),/removed/);
  assert.match(monitor(t,{...m,shortlist:[run(parseAlert(jan))]}),/flipped/);
  assert.equal(monitor({...t,status:'Open'},m),'');
});

test('Pine mobile copy, 21 synchronized closed votes, six prior ranges and clean panel',()=>{
  const read = name=>fs.readFileSync(require.resolve('../pinescript/'+name),'utf8');
  const pine = read('fxd_planner.pine'), live = read('fxd_live.pine');
  assert.equal(pine,read('FXD-Trade-Planner-v1.txt'));
  assert.doesNotMatch(pine,/^[ \t]|label\.new|strategy\./m);
  assert.match(pine,/\/\/ END FXD TRADE PLANNER V1\n$/);
  assert.deepEqual([...pine.matchAll(/=f_read\("([A-Z]+)"\)/g)].map(x=>x[1]),FXD.pairs);
  // Specialize Live's new shared helper to BASIC (zero-based offsets 1 and 2).
  const basic = live.replaceAll(',simple int first','').replaceAll('(simple int first)','()')
    .replaceAll('Key,first)', 'Key)').replaceAll(',first+1)', ',2)').replaceAll(',first)', ',1)');
  for (const l of basic.split('\n').filter(s=>/^(f_range|f_levels|f_gap|f_pick|f_final|[a-z]{3}[123] = f_code|v[A-Z]{3} = )/.test(s)))
    assert.ok(pine.includes(l),l);
  assert.ok(live.includes('basic=f_digits(1)'));
  assert.match(pine,/\[v\[1\],time_close,time_close\[1\]\]/);
  assert.match(pine,/\[high\[1\],low\[1\],time,time_close\]/);
  assert.match(pine,/t==ct and u==stamp/);
  assert.match(pine,/nearest\(sign,entry,500\)/);
  for (const l of pine.split('\n')) {
    const stack=[];
    for (const c of l.replace(/"[^"]*"/g,'').replace(/\/\/.*/,'')) {
      if ('(['.includes(c)) stack.push(c);
      if (')]'.includes(c)) assert.equal(stack.pop(),c===')'?'(':'[',l);
      assert.notEqual(c,'"');
    }
    assert.equal(stack.length,0,l);
  }
});

test('Paste → plan → guarded size → pending → journal → revised bias',t=>{
  const {risk,ui,controls,values,change,act} = setupGuard(t);
  const timer=global.setInterval;
  global.setInterval=()=>0;
  try { FXDPlanner.mount(ui,p=>assert.ok(risk.applyPlan(p))); }
  finally { global.setInterval=timer; }
  const get=s=>controls.get('#plan-'+s);
  const paste=s=>{get('alert').value=s;get('import').onclick();assert.equal(get('error').textContent,'');};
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
  const other={id:'other',symbol:'AUDJPY',direction:'LONG',riskPct:1.2,status:'Open'};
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
  return {risk,ui,controls,values,change,act};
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

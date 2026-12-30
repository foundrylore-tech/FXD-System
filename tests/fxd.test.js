'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const FXD = require('../js/fxd');
const cards = require('./cards.json');
const lines = (obj, fmt) => Object.entries(obj).reverse().map(([k,v])=>k+' '+fmt(v)).join('\n');
const counts = x => x < 10 ? String(-x) : '+' + Math.floor(x/10) + (x%10 ? '/-'+x%10 : '');
const sample = c => lines(c.raw, xs=>xs.map(counts).join(' '));
const signedGaps = result => Object.fromEntries(result.shortlist.map(x=>[x.symbol, x.direction==='LONG'?x.gap:-x.gap]));

for (const card of cards) {
  test(card.at + ' PH • 21 pairs and all four inputs', () => {
    const input = {
      votes:lines(card.votes, xs=>xs.join(',')),
      // Synthetic price 10 and boxes chosen to reproduce the inferred votes.
      boxes:lines(card.votes, xs=>'10 '+xs.map(n=>n>0?'9 7':n<0?'13 11':'10 8').join(' ')),
      final:lines(card.final, String),
      card:sample(card)
    };
    for (const [format,text] of Object.entries(input)) {
      const result = FXD.evaluate({at:card.at, feed:'OANDA', format, text},5);
      assert.equal(result.shortlist.length + result.excluded.length,21);
      assert.deepEqual(signedGaps(result),card.gaps);
      for (const [cc, score] of Object.entries(result.scores)) {
        assert.equal(score.value,card.final[cc]);
        if (format==='final') assert.equal(score.tf,null);
        else assert.deepEqual(score.raw.map(r=>r.up*10+r.down),card.raw[cc]);
      }
    }
    const telegram = '==WAGFOREX SCORECARD==\n' + sample(card).replace(/^(\w+) (\S+) (\S+) (\S+)$/gm,'$1\nD1: $2 | H4: $3 | H1: $4');
    assert.deepEqual(signedGaps(FXD.calculate('card',telegram)),card.gaps);
  });
}

test('Exact boundaries, mixed counts and tie behavior',()=>{
  assert.deepEqual([8,9,10,11,12].map(p=>FXD.vote(p,11,9)),[-1,0,0,0,1]);
  assert.throws(()=>FXD.vote(1,1,2));
  const boxes = FXD.pairs.map(p=>p+' 10 9 7 10 8 12 11 13 10 7 5 9 8').join('\n');
  const combined = FXD.pairs.map(p=>p+' 10 10 7 13 10 9 5').join('\n');
  assert.deepEqual(FXD.calculate('boxes',boxes),FXD.calculate('boxes',combined));
  assert.throws(()=>FXD.calculate('boxes',boxes.replace('9 7','6 7')));
  const resolve=(...row)=>FXD.resolve(row.map(n=>({up:Math.floor(n/10),down:n%10})));
  assert.equal(resolve(41,10,2),4);
  assert.equal(resolve(15,20,30),-5);
  assert.equal(resolve(5,20,40),'i');
  assert.equal(resolve(11,11,10),0);
  assert.equal(resolve(30,30,3),0);
  assert.equal(resolve(22,20,0),2);
  const result=FXD.calculate('card',sample(cards[0]));
  assert.equal(result.excluded.filter(x=>x.reason==='Invalid currency').length,6);
  assert.equal(result.excluded.find(x=>x.symbol==='GBPCAD').reason,'Both neutral');
  assert.equal(result.shortlist.find(x=>x.symbol==='EURUSD').tf,'D1');
  assert.equal(FXD.calculate('card',sample(cards[0]),8).shortlist.length,2);
  assert.equal(FXD.calculate('card',sample(cards[1])).shortlist.find(x=>x.symbol==='CADJPY').tf,'H4');
});

test('Incomplete, duplicate, unbalanced, malformed or future input is rejected',()=>{
  const text=sample(cards[0]);
  const votes=lines(cards[0].votes,xs=>xs.join(' '));
  for (const bad of [text.slice(0,text.lastIndexOf('\n')), text+'\nAUD 0 0 0', text.replace('+1/-1','+6/-1'),text.replace('-6','-5'),text.replace('JPY','CHF')]) {
    assert.throws(()=>FXD.calculate('card',bad));
  }
  assert.throws(()=>FXD.calculate('votes',votes.replace('USDJPY','EURUSD')));
  assert.throws(()=>FXD.calculate('votes',votes.replace('0','4')));
  assert.throws(()=>FXD.calculate('votes',votes.split('\n').slice(1).join('\n')));
  assert.throws(()=>FXD.calculate('final',lines(cards[0].final,String).replace('-6','-7')));
  const current={text,format:'card',feed:'OANDA',at:cards[0].at};
  assert.throws(()=>FXD.evaluate({...current,feed:'<img>'}));
  for(const at of ['2024-02-31T01:00','2099-01-01T00:00','2024-01-01T01:23']) assert.throws(()=>FXD.evaluate({...current,at}));
  const state={v:1,source:'fxd',gap:5,current,previous:null};
  assert.deepEqual(FXD.validate(JSON.parse(JSON.stringify(state))),state);
  assert.throws(()=>FXD.validate({...state,v:2}));
  assert.throws(()=>FXD.validate({...state,gap:4}));
  assert.throws(()=>FXD.validate({...state,previous:{}}));
});

test('Risk Guard and journal use the selected scoring engine without rewriting legacy data',()=>{
  const saved=new Map();
  global.window=global;
  global.__WAGFX_SHELL__=true;
  global.localStorage={getItem:k=>saved.get(k)??null};
  global.FXD=FXD;
  require('../js/risk');
  require('../js/journal');
  const {Store,Calc}=global.WagFXRisk;
  const legacy=JSON.stringify({shortlist:[{symbol:'EURUSD',direction:'SHORT',gap:8}]});
  saved.set('wagfx_matrix_v1',legacy);
  const current={format:'card',text:sample(cards[0]),at:cards[0].at,feed:'OANDA'};
  const state={v:1,gap:5,source:'fxd',current,previous:null};
  saved.set(FXD.key,JSON.stringify(state));
  const row=Store.matrix().byTF.FINAL.find(x=>x.symbol==='EURUSD');
  assert.equal(row.direction,'LONG');
  assert.equal(global.WagFXJournal.Trade.normalize({matrix:{FINAL:row}},0).gapScore,6);
  saved.set(FXD.key,JSON.stringify({...state,source:'legacy'}));
  assert.equal(Store.matrix().byTF.D1[0].direction,'SHORT');
  saved.set(FXD.key,'broken');
  assert.equal(Store.matrix().error,true);
  assert.equal(saved.get('wagfx_matrix_v1'),legacy);
  assert.deepEqual([49,50,99,100,199,200,299,300,399,400].map(n=>Calc.bracket(n)?.req),[undefined,2,2,3,3,4,4,5,5,undefined]);
  assert.equal(Calc.bracket(400).beyond,true);
});

test('Snapshot editor • samples, drafts, save, changes and legacy switching', () => {
  // Exercise handlers without a browser or network.
  const saved = new Map();
  global.window=global;
  global.FXD=FXD;
  global.localStorage={getItem:k=>saved.get(k)??null, setItem:(k,v)=>saved.set(k,v)};
  global.addEventListener=()=>{};
  global.dispatchEvent=()=>{};
  require('../js/fxd-ui');
  const controls = new Map();
  const el = id => controls.get('fx-'+id);
  const root = {
    set innerHTML(html) {
      for(const [,id] of html.matchAll(/id="([^"]+)"/g)) {
        controls.set(id, {id, value:'', dataset:{}, classList:{toggle(){}}, setAttribute(){}, scrollIntoView(){}});
      }
    },
    querySelector: selector=>controls.get(selector.slice(1)),
    querySelectorAll: ()=>[]
  };
  function click(id, dataset={}) {
    const button=el(id)||{dataset};
    button.onclick?.();
    root.onclick({target:{closest:()=>button}});
  }
  let picked;
  const legacy={};
  FXD.mount(root,legacy,s=>{picked=s;});
  click('save');
  assert.equal(saved.size,0);
  el('AUD').value='3';
  click(null,{demo:'0'});
  assert.equal(el('total').textContent,'4 / 21');
  click(null,{demo:'1'});
  assert.equal(el('total').textContent,'10 / 21');
  click('new');
  assert.equal(el('AUD').value,'3');
  assert.equal(saved.size,0);
  for (const [c,v] of Object.entries(cards[0].final)) el(c).value=String(v);
  el('at').value=cards[0].at;
  click('save');
  assert.equal(FXD.load().current.format,'final');
  click(null,{symbol:'GBPUSD'});
  assert.equal(picked,'GBPUSD');
  click('new');
  el('format').value='card';
  el('format').onchange();
  el('text').value='AUD 0 0 0';
  click('save');
  assert.equal(FXD.load().current.format,'final');
  el('at').value=cards[1].at;
  el('text').value=sample(cards[1]);
  click('save');
  assert.match(el('review').textContent,/Flip SELL AUDUSD/);
  assert.equal(FXD.load().previous.at,cards[0].at);
  el('gap').value='8';
  el('gap').onchange();
  assert.equal(el('total').textContent,'8 / 21');
  click('old');
  assert.equal(legacy.hidden,false);
  assert.equal(FXD.load().source,'legacy');
  click('main');
  assert.equal(legacy.hidden,true);
  assert.equal(FXD.load().gap,8);
});

test('Full suite backup and restore • round trip, old backup and invalid FXD payload', async () => {
  const fs=require('node:fs'), vm=require('node:vm');
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const shell=[...html.matchAll(/<script>([^]*?)<\/script>/g)].find(m=>m[1].includes('SUITE_KEYS'))[1];
  const storage=new Map();
  const elements={};
  const doc={
    getElementById: id=>elements[id]??={addEventListener(event,fn){this[event]=fn;}},
    querySelector: id=>doc.getElementById(id),
    querySelectorAll: ()=>[],
    createElement: ()=>({click(){},remove(){}}),
    body:{appendChild(){}}
  };
  let blob;
  const component={mount:()=>({refresh(){}})};
  const window={WagFXMatrix:component,WagFXRisk:component,WagFXJournal:component};
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
  vm.runInNewContext(shell,{
    FXD:{...FXD,...component},window,localStorage,document:doc,history:{},location:{hash:''},
    Blob,URL:{createObjectURL(b){blob=b;},revokeObjectURL(){}},setTimeout(){},clearTimeout(){}
  });
  const current={format:'card',text:sample(cards[0]),at:cards[0].at,feed:'OANDA'};
  const state={v:1,gap:5,source:'fxd',current,previous:null};
  storage.set(FXD.key,JSON.stringify(state));
  storage.set('wagfx_journal_v1','[{"id":"keep"}]');
  elements['shell-backup-all'].click();
  const payload=JSON.parse(await blob.text());
  assert.deepEqual(payload.storage[FXD.key],state);
  const restore=async data=>{
    const file={text:async()=>JSON.stringify(data),name:'test.json'};
    elements['shell-restore-all'].change({target:{files:[file]}});
    await new Promise(resolve=>setImmediate(resolve));
  };
  storage.clear();
  await restore(payload);
  assert.deepEqual(JSON.parse(storage.get(FXD.key)),state);
  assert.equal(storage.get('wagfx_journal_v1'),'[{"id":"keep"}]');
  payload.storage[FXD.key].v=999;
  payload.storage.wagfx_journal_v1=[];
  await restore(payload);
  assert.equal(storage.get('wagfx_journal_v1'),'[{"id":"keep"}]');
  delete payload.storage[FXD.key];
  await restore(payload);
  assert.deepEqual(JSON.parse(storage.get(FXD.key)),state);
  assert.equal(storage.get('wagfx_journal_v1'),'[]');
});

'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const read = name => readFileSync(require.resolve('../pinescript/' + name), 'utf8');
const pine = read('fxd_lines.pine');

// These tests check source contracts and replay the prior-bar rule in Node.
// Rendering, session alignment and actual Pine execution require TradingView.
test('Android copy is complete with flat indentation and balanced delimiters', () => {
  assert.equal(read('FXD-Lines-v1.txt'), pine);
  assert.ok(pine.startsWith('//@version=6\n'));
  assert.ok(pine.trim().endsWith('// END FXD LINES V1'));
  assert.doesNotMatch(pine, /^[ \t]/m);
  for (const line of pine.split('\n')) {
    const stack = [];
    for (const c of line.replace(/"[^"]*"/g, '').replace(/\/\/.*/, '')) {
      if ('(['.includes(c)) stack.push(c);
      if (')]'.includes(c)) assert.equal(stack.pop(), c === ')' ? '(' : '[', line);
      assert.notEqual(c, '"');
    }
    assert.equal(stack.length, 0, line);
  }
});

test('Six data-window series and drawing styles match the three prior ranges', () => {
  assert.equal((pine.match(/= f_get\("/g) || []).length, 3);
  assert.equal((pine.match(/^plot\(/gm) || []).length, 6);
  assert.match(pine, /f_draw\(.+var line ln=line.new.+var label lb=label.new/);
  for (const [unit, width, style] of [['D',1,'dashed'],['W',2,'solid'],['M',3,'solid']]) {
    const u = unit.toLowerCase();
    assert.ok(pine.includes(`[${u}h,${u}l,${u}s,${u}e] = f_get("1${unit}")`));
    for (const side of ['H','L']) {
      const name = 'P'+unit+side, value = u+side.toLowerCase();
      assert.ok(pine.includes(`plot(not audit and show${unit} ? ${value} : na,"${name}",display=display.data_window)`));
      const draw = pine.split('\n').find(l => l.startsWith('draw'+name+' ='));
      assert.ok(draw.includes(`barstate.islast and not audit and f_draw("${name}",${value},show${unit},`));
      assert.ok(draw.includes(`,${width},line.style_${style},`));
    }
  }
});

// Translate just the fixed offsets from f_range into array indices, using broker
// candles with explicit start/end times. Never synthesize weekend bars.
const range = pine.split('\n').find(l => l.startsWith('f_range()'));
function prior(bars, asOf, audit) {
  const offsets = [...range.matchAll(/(high|low)\[(\d+)\]/g)];
  const i = bars.findIndex(b => b.start <= asOf && asOf < b.end);
  if (i < 0) return null;
  return offsets.slice(audit ? 0 : 2, audit ? 2 : 4).map(([, key, offset]) => bars[i - Number(offset)]?.[key]);
}
const bar = (start,end,high,low) => ({start: Date.parse(start),end: Date.parse(end),high,low});
test('Current and historical ranges use closed candles across weekend, holiday and month rollover', () => {
  assert.match(range, /hit=time<=target and target<time_close/);
  assert.match(range, /h=ta.valuewhen\(hit,high\[1\],0\), l=ta.valuewhen\(hit,low\[1\],0\)/);
  assert.ok(range.endsWith('[audit?h:high[1],audit?l:low[1],time,time_close]'));
  const ranges = [
    [bar('2025-01-16T22:00Z','2025-01-17T22:00Z',4,1),bar('2025-01-19T22:00Z','2025-01-20T22:00Z',9,0)],
    [bar('2025-01-12T22:00Z','2025-01-17T22:00Z',4,1),bar('2025-01-19T22:00Z','2025-01-24T22:00Z',9,0)],
    [bar('2024-12-01T22:00Z','2024-12-31T22:00Z',4,1),bar('2025-01-01T22:00Z','2025-01-31T22:00Z',9,0)],
    [bar('2024-12-23T22:00Z','2024-12-24T22:00Z',4,1),bar('2024-12-25T22:00Z','2024-12-26T22:00Z',9,0)]
  ];
  for (const bars of ranges) for (const audit of [true,false]) {
    const [prev, next] = bars;
    assert.deepEqual(prior(bars,prev.start,audit),[undefined,undefined]);
    assert.equal(prior(bars,prev.end,audit),null);
    assert.deepEqual(prior(bars,next.start,audit),[4,1]);
    assert.deepEqual(prior(bars,next.end-1,audit),[4,1]);
    assert.equal(prior(bars,next.end,audit),null);
  }
});

test('EURUSD preset estimates stay display-only, checked against independent rounded daily and weekly reports', () => {
  assert.match(pine,/compare = audit and \(sep or jan\) and syminfo.ticker=="EURUSD"/);
  const presets = [...pine.matchAll(/row\(\d,"(P[DW][HL])",[^,]+,sep\?([\d.]+):([\d.]+),/g)];
  assert.deepEqual(presets.map(m=>m[1]),['PDH','PDL','PWH','PWL']);
  assert.ok(!pine.slice(0,pine.indexOf('compare =')).includes('1.11789'));
  const dates = [...pine.matchAll(/timestamp\("([^"]+)"\)/g)].slice(-2).map(m=>new Date(m[1]).toISOString());
  assert.deepEqual(dates,['2024-09-20T06:00:00.000Z','2025-01-20T03:00:00.000Z']);
  // UOB FX Insights and Mizuho weekly reports linked in README.
  const reports = [[1.1178,1.1067,1.1102,1.1002],[1.0330,1.0264,1.0354,1.0177]];
  const errors = reports.map((values, i) => values.map((value,j) =>
    Number((Math.abs(value-Number(presets[j][2+i]))*10000).toFixed(1))));
  assert.deepEqual(errors,[[0.9,1.7,0.1,0.1],[0,1,0.4,0.2]]);
  assert.match(pine,/row\(5,"PMH",[^,]+,missingPrice,/);
  assert.match(pine,/row\(6,"PML",[^,]+,missingPrice,/);
});

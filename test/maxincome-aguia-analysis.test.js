'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {analyzeCandles,aggregate,ema,rsi}=require('../src/maxincome-aguia-analysis');
function makeCandles(n=260,trend=0.0002){
 const out=[];let p=1.1;
 for(let i=0;i<n;i++){const o=p;p*=1+trend;const c=p;out.push({time:(i+1)*900000,open:o,high:Math.max(o,c)*1.0003,low:Math.min(o,c)*0.9997,close:c,volume:100+i%7});}
 return out;
}
test('EMA and RSI calculate finite values',()=>{assert.ok(ema(Array.from({length:60},(_,i)=>i+1),20)>0);assert.ok(rsi(Array.from({length:30},(_,i)=>i+1))>90);});
test('aggregate groups four M15 candles into H1',()=>{const a=aggregate(makeCandles(8),4);assert.equal(a.length,2);assert.equal(a[0].time,900000);});
test('analysis returns a manual-only result with no order execution',()=>{const now=300*900000;const r=analyzeCandles(makeCandles(260), 'EURUSD', now);assert.equal(r.executionEnabled,false);assert.ok(['CALL','PUT','AGUARDAR'].includes(r.signal));assert.equal(r.interval,'15m');});
test('rejects unsupported synthetic assets rather than inventing data',()=>{assert.throws(()=>analyzeCandles(makeCandles(),'BULLMARKET',300*900000),/não suportado/);});
test('rejects malformed candle history',()=>{const c=makeCandles();c[10].high=0;assert.throws(()=>analyzeCandles(c,'EURUSD',300*900000),/Candles inválidos/);});

test('stale candles force AGUARDAR even when technical score is high',()=>{
 const candles=makeCandles(260,0.0004);
 const now=candles[candles.length-1].time+15*60*1000+8*60*60*1000;
 const r=analyzeCandles(candles,'EURUSD',now);
 assert.equal(r.signal,'AGUARDAR');assert.equal(r.dataFresh,false);
 assert.ok(r.warnings.some(x=>x.includes('Dados atrasados')));
});

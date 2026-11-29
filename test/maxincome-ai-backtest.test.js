'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { backtestMaxIncomeAI, validateCandles } = require('../src/maxincome-ai-backtest');

function makeCandles(count = 120) {
  const start = Date.UTC(2026, 0, 1);
  let close = 100;
  const candles = [];
  for (let i = 0; i < count; i += 1) {
    let change = 0.2;
    if (i >= 85) change = i % 2 === 0 ? 0.12 : -0.08;
    const open = close;
    close += change;
    candles.push({
      openTime: start + i * 900000,
      closeTime: start + i * 900000 + 899999,
      open, high: Math.max(open, close) + 0.25,
      low: Math.min(open, close) - 0.25,
      close, volume: i === 99 ? 1800 : 1000
    });
  }
  return candles;
}

test('validates chronological, well-formed OHLCV history', () => {
  assert.equal(validateCandles(makeCandles()), true);
  const bad = makeCandles();
  bad[3].high = bad[3].low - 1;
  assert.equal(validateCandles(bad), false);
  assert.equal(validateCandles(makeCandles(20)), false);
  const unordered = makeCandles();
  unordered[5].closeTime = unordered[4].closeTime;
  assert.equal(validateCandles(unordered), false);
});

test('backtest report uses planned capital and enforces exposure cap, costs and no leverage', () => {
  const result = backtestMaxIncomeAI(makeCandles(), { startingCapital: 300 });
  assert.equal(result.startingCapital, 300);
  assert.ok(result.endingCapital >= 0);
  assert.ok(Number.isFinite(result.maxDrawdownPct));
  assert.ok(result.trades.length > 0, 'synthetic qualifying setup should create a research trade');
  assert.ok(result.trades.every(t => t.notional <= 300 * 0.25 + 1e-8));
  assert.ok(result.trades.every(t => t.quantity > 0 && t.fees >= 0));
  assert.equal(result.assumptions.noLeverage, true);
});

test('closed-candle signal fills at the following candle open, not the signal close', () => {
  const candles = makeCandles();
  candles[100].open = candles[99].close + 0.03;
  candles[100].high = candles[100].open + 0.25;
  candles[100].low = candles[100].open - 0.25;
  candles[100].close = candles[100].open + 0.04;
  const result = backtestMaxIncomeAI(candles, { slippagePct: 0, feeRate: 0 });
  assert.ok(result.trades.length > 0);
  assert.equal(result.trades[0].entryIndex, 100);\n  assert.equal(result.trades[0].entryTime, candles[100].openTime);
  assert.equal(result.trades[0].entry, candles[100].open);
});

test('stop is conservatively assumed before target when both touched', () => {
  const result = backtestMaxIncomeAI(makeCandles(), { slippagePct: 0, feeRate: 0 });
  assert.equal(result.assumptions.sameCandleStopAndTarget, 'STOP_FIRST');
});

test('rejects invalid capital, risk and malformed data', () => {
  assert.throws(() => backtestMaxIncomeAI(makeCandles(), { startingCapital: 0 }), /Parâmetros de risco inválidos/);
  assert.throws(() => backtestMaxIncomeAI(makeCandles(), { riskPct: 5 }), /Parâmetros de risco inválidos/);
  assert.throws(() => backtestMaxIncomeAI(makeCandles(30)), /Histórico inválido/);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchClosedCandles, fetchUsdtBrl } = require('../src/maxincome-ai-market-data');

function rowsFor(now, count = 60, intervalMs = 900000) {
  return Array.from({ length: count }, (_, i) => {
    const openTime = now - (count - i) * intervalMs;
    return [openTime, '100', '101', '99', '100.5', '123', openTime + intervalMs - 1];
  });
}

test('fetches, maps and excludes still-open Binance candles', async () => {
  const now = 10_000_000_000;
  const rows = rowsFor(now);
  rows.push([now, '100', '101', '99', '100', '1', now + 899999]);
  const candles = await fetchClosedCandles('BTCUSDT', '15m', 7, {
    now, fetchImpl: async () => ({ ok: true, json: async () => rows })
  });
  assert.equal(candles.length, 60);
  assert.equal(candles[0].openTime, rows[0][0]);
  assert.equal(candles[0].close, 100.5);
  assert.ok(candles.every(c => c.closeTime < now));
});

test('rejects unsupported symbol, interval and period', async () => {
  await assert.rejects(fetchClosedCandles('BTCUSD', '15m', 7), /ativo USDT válido/);
  await assert.rejects(fetchClosedCandles('BTCUSDT', '1m', 7), /ativo USDT válido/);
  await assert.rejects(fetchClosedCandles('BTCUSDT', '15m', 120), /ativo USDT válido/);
});

test('reads positive USDT/BRL ticker price', async () => {
  const price = await fetchUsdtBrl(async () => ({ ok: true, json: async () => ({ price: '5.42' }) }));
  assert.equal(price, 5.42);
});

test('triangulates USDT/BRL when direct pair is unavailable', async () => {
  const price = await fetchUsdtBrl(async url => {
    if (url.includes('USDTBRL')) return { ok: false, status: 400 };
    if (url.includes('BTCBRL')) return { ok: true, json: async () => ({ price: '540000' }) };
    if (url.includes('BTCUSDT')) return { ok: true, json: async () => ({ price: '100000' }) };
    throw new Error('unexpected symbol');
  });
  assert.equal(price, 5.4);
});

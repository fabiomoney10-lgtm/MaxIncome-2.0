'use strict';
const { fetchClosedCandles, fetchUsdtBrl } = require('../src/maxincome-ai-market-data');

(async () => {
  const [candles, usdtBrl] = await Promise.all([
    fetchClosedCandles('BTCUSDT', '15m', 7),
    fetchUsdtBrl()
  ]);
  if (candles.length < 60 || !(usdtBrl > 0)) {
    throw new Error('Binance smoke test returned insufficient candles or invalid FX.');
  }
  console.log('Binance public market smoke test passed:', {
    symbol: 'BTCUSDT', interval: '15m', candles: candles.length,
    lastClosedCandle: new Date(candles.at(-1).closeTime).toISOString(),
    usdtBrl
  });
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

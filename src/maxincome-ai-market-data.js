'use strict';

const BASES = ['https://api.binance.com', 'https://data-api.binance.vision'];
const INTERVALS = { '15m': 15 * 60 * 1000, '1h': 60 * 60 * 1000 };

async function requestKlines(symbol, interval, startTime, endTime, fetchImpl = globalThis.fetch) {
  let lastError;
  const query = new URLSearchParams({
    symbol, interval, startTime: String(startTime), endTime: String(endTime), limit: '1000'
  });
  for (const base of BASES) {
    try {
      const response = await fetchImpl(base + '/api/v3/klines?' + query.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error('Binance HTTP ' + response.status);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('Resposta de candles inválida.');
      return rows;
    } catch (error) { lastError = error; }
  }
  throw new Error('Histórico público Binance indisponível: ' + (lastError?.message || 'erro desconhecido'));
}

async function fetchClosedCandles(symbol, interval = '15m', days = 30, options = {}) {
  const normalized = String(symbol || '').toUpperCase();
  const duration = INTERVALS[interval];
  const spanDays = Number(days);
  if (!/^[A-Z0-9]{3,20}USDT$/.test(normalized) || !duration ||
      !Number.isInteger(spanDays) || spanDays < 7 || spanDays > 90) {
    throw new TypeError('Informe um ativo USDT válido, intervalo 15m/1h e período entre 7 e 90 dias.');
  }
  const now = Number(options.now ?? Date.now());
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const start = now - spanDays * 24 * 60 * 60 * 1000;
  let cursor = start;
  const all = [];
  // 15m at 90 days is 8,640 candles; 1h is 2,160.
  while (cursor < now) {
    const rows = await requestKlines(normalized, interval, cursor, now, fetchImpl);
    if (!rows.length) break;
    for (const row of rows) {
      const candle = {
        openTime: Number(row[0]), open: Number(row[1]), high: Number(row[2]),
        low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]),
        closeTime: Number(row[6])
      };
      if (candle.closeTime < now && candle.openTime >= start &&
          [candle.openTime, candle.open, candle.high, candle.low, candle.close,
            candle.volume, candle.closeTime].every(Number.isFinite)) {
        all.push(candle);
      }
    }
    const next = Number(rows[rows.length - 1][0]) + duration;
    if (!Number.isFinite(next) || next <= cursor) throw new Error('Paginação de candles não avançou.');
    cursor = next;
    if (rows.length < 1000) break;
  }
  const unique = [...new Map(all.map(c => [c.openTime, c])).values()]
    .sort((a, b) => a.openTime - b.openTime);
  if (unique.length < 60) throw new Error('Histórico Binance insuficiente para backtest.');
  return unique;
}

async function fetchTickerPrice(symbol, fetchImpl) {
  let lastError;
  for (const base of BASES) {
    try {
      const response = await fetchImpl(base + '/api/v3/ticker/price?symbol=' + encodeURIComponent(symbol), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Binance HTTP ' + response.status);
      const body = await response.json();
      const price = Number(body.price);
      if (Number.isFinite(price) && price > 0) return price;
      throw new Error('Cotação ' + symbol + ' inválida.');
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('Cotação indisponível.');
}

async function fetchUsdtBrl(fetchImpl = globalThis.fetch) {
  try {
    return await fetchTickerPrice('USDTBRL', fetchImpl);
  } catch {
    // Fallback triangulation if the direct USDT/BRL spot pair is unavailable.
    const [btcBrl, btcUsdt] = await Promise.all([
      fetchTickerPrice('BTCBRL', fetchImpl),
      fetchTickerPrice('BTCUSDT', fetchImpl)
    ]);
    const rate = btcBrl / btcUsdt;
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('Cotação triangulada USDT/BRL inválida.');
    return rate;
  }
}
module.exports = { fetchClosedCandles, fetchUsdtBrl, requestKlines, fetchTickerPrice };

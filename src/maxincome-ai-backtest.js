'use strict';

// Research-only long Spot backtest. Signals use closed candles and fill at the
// next candle open. This is not a live trading or order-execution module.

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function emaAt(values, end, period) {
  if (end + 1 < period) return null;
  const multiplier = 2 / (period + 1);
  let value = mean(values.slice(0, period));
  for (let i = period; i <= end; i += 1) value = values[i] * multiplier + value * (1 - multiplier);
  return value;
}

function rsiAt(values, end, period = 14) {
  if (end < period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i <= end; i += 1) {
    const change = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (avgLoss === 0) return avgGain > 0 ? 100 : 50;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atrAt(candles, end, period = 14) {
  if (end < period) return null;
  const ranges = [];
  for (let i = end - period + 1; i <= end; i += 1) {
    const previousClose = candles[i - 1].close;
    ranges.push(Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - previousClose),
      Math.abs(candles[i].low - previousClose)
    ));
  }
  return mean(ranges);
}

function validateCandles(candles) {
  if (!Array.isArray(candles) || candles.length < 60) return false;
  let previousTime = -Infinity;
  return candles.every(c => {
    const valid = c && [c.open, c.high, c.low, c.close, c.volume, c.closeTime].every(Number.isFinite) &&
      c.open > 0 && c.low > 0 && c.close > 0 &&
      c.high >= Math.max(c.open, c.close, c.low) &&
      c.low <= Math.min(c.open, c.close, c.high) &&
      c.volume >= 0 && c.closeTime > previousTime;
    if (valid) previousTime = c.closeTime;
    return valid;
  });
}

function backtestMaxIncomeAI(inputCandles, options = {}) {
  const startingCapital = Number(options.startingCapital ?? 300);
  const riskPct = Number(options.riskPct ?? 0.5);
  const maxExposurePct = Number(options.maxExposurePct ?? 25);
  const maxDailyLossPct = Number(options.maxDailyLossPct ?? 2);
  const feeRate = Number(options.feeRate ?? 0.001);
  const slippagePct = Number(options.slippagePct ?? 0.0005);
  const stopAtrMultiple = Number(options.stopAtrMultiple ?? 1.5);
  const rewardRisk = Number(options.rewardRisk ?? 2);
  const parameters = [startingCapital, riskPct, maxExposurePct, maxDailyLossPct, feeRate,
    slippagePct, stopAtrMultiple, rewardRisk];

  if (!validateCandles(inputCandles)) throw new TypeError('Histórico inválido: são necessárias 60+ candles OHLCV válidas e cronológicas.');
  if (!parameters.every(Number.isFinite) || startingCapital <= 0 ||
      riskPct <= 0 || riskPct > 2 || maxExposurePct <= 0 || maxExposurePct > 100 ||
      maxDailyLossPct <= 0 || maxDailyLossPct > 10 || feeRate < 0 || feeRate > 0.02 ||
      slippagePct < 0 || slippagePct > 0.05 || stopAtrMultiple <= 0 || rewardRisk <= 0) {
    throw new TypeError('Parâmetros de risco inválidos.');
  }

  const candles = inputCandles.map(c => ({ ...c }));
  const closes = candles.map(c => c.close);
  let equity = startingCapital;
  let peakEquity = startingCapital;
  let maxDrawdownPct = 0;
  let position = null;
  let dailyKey = '';
  let dailyStartEquity = startingCapital;
  let dailyRealizedPnl = 0;
  const trades = [];
  const equityCurve = [];

  function markEquity(value) {
    peakEquity = Math.max(peakEquity, value);
    if (peakEquity > 0) maxDrawdownPct = Math.max(maxDrawdownPct, (peakEquity - value) / peakEquity * 100);
  }

  function closePosition(index, rawExit, reason) {
    const p = position;
    const exit = rawExit * (1 - slippagePct);
    const grossPnl = (exit - p.entry) * p.quantity;
    const exitFee = exit * p.quantity * feeRate;
    const netPnl = grossPnl - p.entryFee - exitFee;
    equity += netPnl;
    dailyRealizedPnl += netPnl;
    trades.push({
      entryIndex: p.entryIndex,\n      entryTime: candles[p.entryIndex].openTime ?? candles[p.entryIndex].closeTime,
      exitTime: candles[index].closeTime,
      entry: p.entry, exit, quantity: p.quantity, notional: p.entry * p.quantity,
      stop: p.stop, target: p.target, reason, grossPnl,
      fees: p.entryFee + exitFee, netPnl, barsHeld: index - p.entryIndex
    });
    position = null;
  }

  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    const day = new Date(candle.closeTime).toISOString().slice(0, 10);
    if (day !== dailyKey) {
      dailyKey = day;
      dailyStartEquity = equity;
      dailyRealizedPnl = 0;
    }

    if (position && i >= position.entryIndex) {
      const stopHit = candle.low <= position.stop;
      const targetHit = candle.high >= position.target;
      if (stopHit || targetHit) {
        // Conservative ordering when OHLC cannot reveal which level was first.
        const reason = stopHit ? 'STOP' : 'TARGET';
        const rawExit = reason === 'STOP' ? Math.min(candle.open, position.stop) : Math.max(candle.open, position.target);
        closePosition(i, rawExit, reason);
      }
    }

    const unrealized = position ? (candle.close - position.entry) * position.quantity - position.entryFee : 0;
    markEquity(equity + unrealized);
    equityCurve.push({ time: candle.closeTime, equity: equity + unrealized });

    if (position || i >= candles.length - 1) continue;
    const dailyLossLimit = dailyStartEquity * maxDailyLossPct / 100;
    if (dailyRealizedPnl <= -dailyLossLimit) continue;

    const ema20 = emaAt(closes, i, 20);
    const ema50 = emaAt(closes, i, 50);
    const rsi = rsiAt(closes, i, 14);
    const atr = atrAt(candles, i, 14);
    if (![ema20, ema50, rsi, atr].every(Number.isFinite) || atr <= 0) continue;

    const priorVolumes = candles.slice(Math.max(0, i - 20), i).map(c => c.volume);
    const avgVolume = mean(priorVolumes);
    const volumeRatio = avgVolume > 0 ? candle.volume / avgVolume : 0;
    const atrPct = atr / candle.close * 100;
    const setup = ema20 > ema50 && candle.close > ema20 &&
      rsi >= 50 && rsi <= 68 && volumeRatio >= 1.2 &&
      atrPct >= 0.15 && atrPct <= 3.5;
    if (!setup) continue;

    // Avoid look-ahead: a closed-candle signal fills no earlier than next open.
    const next = candles[i + 1];
    const entry = next.open * (1 + slippagePct);
    const stopDistance = atr * stopAtrMultiple;
    const stop = entry - stopDistance;
    if (stop <= 0) continue;
    const target = entry + stopDistance * rewardRisk;
    const riskBudget = equity * riskPct / 100;
    const maxNotional = equity * maxExposurePct / 100;
    const estimatedRiskPerUnit = entry - stop + entry * (feeRate * 2 + slippagePct * 2);
    const quantity = Math.min(riskBudget / estimatedRiskPerUnit, maxNotional / entry);
    if (!(quantity > 0) || !Number.isFinite(quantity)) continue;

    const notional = entry * quantity;
    const entryFee = notional * feeRate;
    if (notional + entryFee > equity) continue;
    position = { entry, quantity, entryFee, stop, target, entryIndex: i + 1 };
  }

  if (position) {
    const lastIndex = candles.length - 1;
    closePosition(lastIndex, candles[lastIndex].close, 'END_OF_DATA');
    markEquity(equity);
    equityCurve.push({ time: candles[lastIndex].closeTime, equity });
  }

  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl < 0);
  const grossWins = wins.reduce((sum, t) => sum + t.netPnl, 0);
  const grossLosses = Math.abs(losses.reduce((sum, t) => sum + t.netPnl, 0));
  return {
    strategy: 'EMA20/50 trend + RSI + relative volume + ATR; research candidate only',
    startingCapital, endingCapital: equity, netPnl: equity - startingCapital,
    returnPct: (equity / startingCapital - 1) * 100,
    tradeCount: trades.length, wins: wins.length, losses: losses.length,
    winRatePct: trades.length ? wins.length / trades.length * 100 : 0,
    expectancyPerTrade: trades.length ? trades.reduce((sum, t) => sum + t.netPnl, 0) / trades.length : 0,
    profitFactor: grossLosses > 0 ? grossWins / grossLosses : (grossWins > 0 ? 'Infinity' : 0),
    maxDrawdownPct, feesPaid: trades.reduce((sum, t) => sum + t.fees, 0),
    trades, equityCurve,
    assumptions: {
      signalOnClosedCandle: true, entry: 'next candle open with adverse slippage',
      sameCandleStopAndTarget: 'STOP_FIRST', feeRatePerSide: feeRate,
      slippagePerSide: slippagePct, riskPct, maxExposurePct, maxDailyLossPct,
      stopAtrMultiple, rewardRisk, noLeverage: true, spotLongOnly: true
    }
  };
}

module.exports = { backtestMaxIncomeAI, validateCandles, emaAt, rsiAt, atrAt };

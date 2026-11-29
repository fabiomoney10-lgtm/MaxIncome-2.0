# MaxIncome AI — personal research backtest

This branch adds a research-only backtest for Binance Spot, long-only, with the user's planned R$300 capital converted to the actual quote currency before any real use. The default test capital is 300 quote units and must not be confused with an exact BRL-to-USDT conversion.

## Candidate setup (not proven profitable)
- Closed-candle trend: EMA20 > EMA50 and close > EMA20.
- RSI 14 between 50 and 68.
- Candle volume at least 1.2× the prior 20-candle average.
- ATR% filter from 0.15% to 3.5%.
- Stop: 1.5× ATR; target: 2R.
- Signal at candle close; entry at next candle open with adverse slippage.
- If stop and target are both touched in one candle, stop is assumed first.
- No leverage, no shorting, no order submission.

## Capital/risk defaults
- Risk budget: 0.5% of equity per trade.
- Maximum position notional: 25% of equity.
- Daily realized-loss stop: 2% of start-of-day equity.
- Fees: 0.1% per side default; confirm the user's Binance fee tier.
- Slippage: 0.05% per side default; test higher-cost scenarios too.

These defaults are research controls, not financial advice or profit guarantees. This strategy has not been validated as profitable.

## Test
Run `node --test test/maxincome-ai-backtest.test.js`.

For evaluation, use chronological closed Binance Spot candles, multiple market regimes, out-of-sample periods, buy-and-hold comparison, and fee/slippage sensitivity. Do not choose or tune the strategy using the final test period. This module is isolated from the server and cannot place orders.

## Dashboard integration on the feature branch

- Open `/maxincome-ai` to run a historical Binance Spot backtest for BTCUSDT, ETHUSDT, SOLUSDT, or XRPUSDT.
- The endpoint `GET /api/maxincome-ai/backtest?symbol=BTCUSDT&days=30&capitalBRL=300` fetches closed 15m candles (7–90 days), converts BRL to USDT using Binance's public rate (direct or BTC triangulation), and returns a report.
- Historical candles are paginated and still-open candles are excluded.
- This endpoint is read-only market-data analysis. It does not use account credentials or place orders.
- Results are available only after this feature branch is merged/deployed; no production Render deployment is performed by this PR.

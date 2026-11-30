'use strict';

// Independent market-analysis engine for manual Águia Broker decisions.
// Uses public Yahoo Finance candles; it does not connect to the broker or place orders.

const SYMBOLS = {
  EURUSD: { yahoo: 'EURUSD=X', label: 'EUR/USD', kind: 'forex' },
  EURCAD: { yahoo: 'EURCAD=X', label: 'EUR/CAD', kind: 'forex' },
  AUDCAD: { yahoo: 'AUDCAD=X', label: 'AUD/CAD', kind: 'forex' },
  BTCUSD: { yahoo: 'BTC-USD', label: 'BTC/USD', kind: 'crypto' },
  ETHUSD: { yahoo: 'ETH-USD', label: 'ETH/USD', kind: 'crypto' }
};

function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; }
function ema(values, period) {
  if (values.length < period) return null;
  let v = mean(values.slice(0, period));
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) v = values[i] * k + v * (1 - k);
  return v;
}
function rsi(values, period = 14) {
  if (values.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0);
  }
  let ag = gain / period, al = loss / period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (!al) return ag ? 100 : 50;
  return 100 - 100 / (1 + ag / al);
}
function atr(candles, period = 14) {
  if (candles.length <= period) return null;
  const tr = [];
  for (let i = candles.length - period; i < candles.length; i++) {
    const p = candles[i - 1].close, c = candles[i];
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p)));
  }
  return mean(tr);
}
function aggregate(candles, factor) {
  const out = [];
  for (let i = 0; i + factor <= candles.length; i += factor) {
    const part = candles.slice(i, i + factor);
    out.push({ time: part[0].time, open: part[0].open,
      high: Math.max(...part.map(x => x.high)), low: Math.min(...part.map(x => x.low)),
      close: part[part.length - 1].close,
      volume: part.reduce((s, x) => s + (x.volume || 0), 0) });
  }
  return out;
}
function analyzeCandles(candles, symbol = 'EURUSD', now = Date.now()) {
  const meta = SYMBOLS[symbol];
  if (!meta) throw new TypeError('Ativo não suportado. Escolha EURUSD, EURCAD, AUDCAD, BTCUSD ou ETHUSD.');
  if (!Array.isArray(candles) || candles.length < 220) throw new TypeError('Histórico insuficiente: envie pelo menos 220 candles M15.');
  let prev = 0;
  for (const c of candles) {
    if (![c.time,c.open,c.high,c.low,c.close].every(Number.isFinite) ||
      c.open <= 0 || c.low <= 0 || c.high < Math.max(c.open,c.close,c.low) ||
      c.low > Math.min(c.open,c.close,c.high) || c.time <= prev) {
      throw new TypeError('Candles inválidos ou fora de ordem.');
    }
    prev = c.time;
  }
  const closed = candles.filter(c => c.time + 15 * 60 * 1000 <= now);
  if (closed.length < 220) throw new TypeError('Aguardando histórico suficiente de candles fechados.');
  const m15 = closed.slice(-260), h1 = aggregate(closed, 4).slice(-150);
  const closes = m15.map(c => c.close), hcloses = h1.map(c => c.close);
  const e20 = ema(closes,20), e50 = ema(closes,50), he20 = ema(hcloses,20), he50 = ema(hcloses,50);
  const r = rsi(closes,14), a = atr(m15,14), last = m15[m15.length-1], prevC = m15[m15.length-2];
  const range = Math.max(last.high-last.low, Number.EPSILON), body = Math.abs(last.close-last.open);
  const resistance = Math.max(...m15.slice(-49,-1).map(c=>c.high));
  const support = Math.min(...m15.slice(-49,-1).map(c=>c.low));
  const atrPct = a / last.close * 100;
  const distResistance = (resistance-last.close)/a;
  const distSupport = (last.close-support)/a;
  const volatilityOk = meta.kind === 'forex' ? atrPct >= 0.008 && atrPct <= 0.8 : atrPct >= 0.04 && atrPct <= 4.5;
  const breakoutUp = last.close > resistance && last.close > last.open;
  const breakoutDown = last.close < support && last.close < last.open;
  const bullishCandle = last.close > last.open && body/range >= 0.45;
  const bearishCandle = last.close < last.open && body/range >= 0.45;
  const trendUp = e20 > e50 && last.close > e20;
  const trendDown = e20 < e50 && last.close < e20;
  const hTrendUp = he20 > he50 && hcloses[hcloses.length-1] > he20;
  const hTrendDown = he20 < he50 && hcloses[hcloses.length-1] < he20;
  const rsiCall = r >= 52 && r <= 68, rsiPut = r >= 32 && r <= 48;
  const vol = last.volume || 0, priorVol = mean(m15.slice(-21,-1).map(c=>c.volume||0));
  const volumeAvailable = vol > 0 && priorVol > 0;
  const volumeConfirm = volumeAvailable ? vol >= priorVol * 1.15 : null;

  let call = 0, put = 0; const callReasons = [], putReasons = [], warnings = [];
  const add = (side, pts, reason) => { if(side==='CALL'){call+=pts;callReasons.push(reason);}else{put+=pts;putReasons.push(reason);} };
  if(trendUp) add('CALL',2,'Tendência M15: EMA20 acima da EMA50 e preço acima da EMA20.');
  if(trendDown) add('PUT',2,'Tendência M15: EMA20 abaixo da EMA50 e preço abaixo da EMA20.');
  if(hTrendUp) add('CALL',2,'Confirmação H1 alinhada para alta.');
  if(hTrendDown) add('PUT',2,'Confirmação H1 alinhada para baixa.');
  if(rsiCall) add('CALL',1,'RSI em faixa de momentum comprador (52–68).');
  if(rsiPut) add('PUT',1,'RSI em faixa de momentum vendedor (32–48).');
  if(bullishCandle) add('CALL',1,'Candle de força compradora com corpo relevante.');
  if(bearishCandle) add('PUT',1,'Candle de força vendedora com corpo relevante.');
  if(breakoutUp) add('CALL',2,'Fechamento rompeu a máxima recente (48 candles).');
  if(breakoutDown) add('PUT',2,'Fechamento rompeu a mínima recente (48 candles).');
  if(volumeConfirm === true) {
    if(last.close>last.open) add('CALL',1,'Volume acima de 1,15× a média recente.');
    if(last.close<last.open) add('PUT',1,'Volume acima de 1,15× a média recente.');
  } else if(!volumeAvailable) warnings.push('Volume não disponível/confiável para este feed; não foi usado como confirmação.');
  if(!volatilityOk) warnings.push('Volatilidade fora da faixa definida; sinal bloqueado.');
  if(distResistance >= 0 && distResistance < 0.35) { call=Math.max(0,call-2); warnings.push('Preço muito próximo da resistência; CALL penalizado.'); }
  if(distSupport >= 0 && distSupport < 0.35) { put=Math.max(0,put-2); warnings.push('Preço muito próximo do suporte; PUT penalizado.'); }
  const threshold = 7;
  let signal = 'AGUARDAR', score = Math.max(call,put), sideReasons = [];
  if(volatilityOk && call>=threshold && call>put+1) { signal='CALL';score=call;sideReasons=callReasons; }
  else if(volatilityOk && put>=threshold && put>call+1) { signal='PUT';score=put;sideReasons=putReasons; }
  else warnings.push('Filtros não convergiram com força suficiente; aguardar novo fechamento.');
  const dataAgeMinutes = Math.max(0, (now - (last.time + 15 * 60 * 1000)) / 60000);
  const maxAgeMinutes = meta.kind === 'crypto' ? 45 : 90;
  const dataFresh = dataAgeMinutes <= maxAgeMinutes;
  if (!dataFresh) { signal='AGUARDAR'; score=Math.max(call,put); sideReasons=[]; warnings.push('Dados atrasados ('+Math.round(dataAgeMinutes)+' min); nenhum sinal é liberado.'); }
  const time = new Date(last.time).toISOString();
  return {
    symbol, label:meta.label, signal, score:Math.min(10,score), threshold,
    analyzedAt:new Date(now).toISOString(), candleTime:time, dataAgeMinutes:Number(dataAgeMinutes.toFixed(1)), dataFresh, interval:'15m', confirmation:'1h',
    referencePrice:last.close, rsi:Number(r.toFixed(2)), atr:Number(a.toPrecision(8)),
    atrPct:Number(atrPct.toFixed(4)), ema20:Number(e20.toPrecision(8)), ema50:Number(e50.toPrecision(8)),
    h1Trend:hTrendUp?'ALTA':hTrendDown?'BAIXA':'NEUTRA',
    support:Number(support.toPrecision(8)), resistance:Number(resistance.toPrecision(8)),
    callScore:call, putScore:put, reasons:sideReasons, warnings,
    expiryHint:signal==='AGUARDAR'?'Sem entrada': 'Use apenas como hipótese de estudo em DEMO; confirme preço e payout na plataforma.',
    provider:'Yahoo Finance chart (dados públicos externos)', executionEnabled:false,
    disclaimer:'Análise técnica experimental. Não é sinal garantido nem cotação oficial da Águia. Não executa ordens.'
  };
}

async function fetchPublicCandles(symbol, options = {}) {
  const meta = SYMBOLS[symbol];
  if (!meta) throw new TypeError('Ativo não suportado.');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const range = meta.kind === 'forex' ? '30d' : '30d';
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(meta.yahoo) +
    '?range=' + range + '&interval=15m&events=div%2Csplits';
  const response = await fetchImpl(url, { headers:{Accept:'application/json','User-Agent':'Mozilla/5.0 MaxIncomeRadar/1.0'}, signal:AbortSignal.timeout(15000) });
  if(!response.ok) throw new Error('Feed público indisponível (HTTP '+response.status+').');
  const json = await response.json(), result = json?.chart?.result?.[0];
  if(json?.chart?.error || !result?.timestamp || !result?.indicators?.quote?.[0]) throw new Error('Feed não retornou candles para '+meta.label+'.');
  const q=result.indicators.quote[0], timestamps=result.timestamp, rows=[];
  for(let i=0;i<timestamps.length;i++){
    const c={time:Number(timestamps[i])*1000,open:Number(q.open[i]),high:Number(q.high[i]),low:Number(q.low[i]),close:Number(q.close[i]),volume:Number(q.volume?.[i]||0)};
    if([c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)&&c.open>0&&c.low>0&&c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high)) rows.push(c);
  }
  if(rows.length<220) throw new Error('Feed retornou poucas velas; tente novamente mais tarde.');
  return rows;
}
module.exports = { SYMBOLS, analyzeCandles, fetchPublicCandles, ema, rsi, atr, aggregate };

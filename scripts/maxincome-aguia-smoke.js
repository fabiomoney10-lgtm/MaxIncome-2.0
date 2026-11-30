'use strict';
const {fetchPublicCandles,analyzeCandles}=require('../src/maxincome-aguia-analysis');
(async()=>{
 const symbol=process.env.AGUIA_SMOKE_SYMBOL||'EURUSD';
 const candles=await fetchPublicCandles(symbol);
 const report=analyzeCandles(candles,symbol);
 if(!report||!['CALL','PUT','AGUARDAR'].includes(report.signal)||report.executionEnabled!==false)throw new Error('Resultado de análise inválido.');
 console.log(JSON.stringify({symbol,candles:candles.length,signal:report.signal,score:report.score,provider:report.provider,executionEnabled:false}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});

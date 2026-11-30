'use strict';
const express=require('express');
const path=require('path');
const {BybitClient}=require('./src/bybit');
const {BybitExecutionGateway}=require('./src/bybit-execution');
const {TradingEngine}=require('./src/trading-engine');
const {SwingEngine}=require('./src/swing-engine');
const {SwingPaperTrader}=require('./src/swing-paper-trader');
const {createReadTokenMiddleware}=require('./src/read-token');
const {createPool,PaperTrader}=require('./src/paper-trader');
const {getSignals}=require('./src/binance-radar');
const {backtestMaxIncomeAI}=require('./src/maxincome-ai-backtest');
const {fetchClosedCandles,fetchUsdtBrl}=require('./src/maxincome-ai-market-data');
const {analyzeCandles,fetchPublicCandles}=require('./src/maxincome-aguia-analysis');

const app=express();
app.disable('x-powered-by');
app.use(express.json({limit:'20kb'}));
app.use(express.static(path.join(__dirname,'public')));
const port=Number(process.env.PORT||10000);
const assets=(process.env.ASSETS||'XRPUSDT,BTCUSDT,ETHUSDT,SOLUSDT').split(',').map(x=>x.trim().toUpperCase()).filter(x=>/^[A-Z0-9]{3,20}USDT$/.test(x));
const bybitEnvironment=(process.env.BYBIT_ENV||(process.env.BYBIT_TESTNET==='false'?'mainnet':'testnet')).toLowerCase();
if(!['testnet','mainnet'].includes(bybitEnvironment))throw new Error('BYBIT_ENV deve ser testnet ou mainnet.');
const client=new BybitClient({apiKey:process.env.BYBIT_API_KEY||'',apiSecret:process.env.BYBIT_SECRET_KEY||'',testnet:bybitEnvironment==='testnet'});
const executionGateway=new BybitExecutionGateway({client,enabled:false});
const engine=new TradingEngine({
 client,assets,legacyXrpReserved:Number(process.env.LEGACY_XRP_RESERVED||6),
 maxRiskBRL:process.env.MAX_RISK_BRL||50,maxDailyLossBRL:process.env.MAX_DAILY_LOSS_BRL||100,
 maxTradesPerDay:process.env.MAX_TRADES_PER_DAY||5,maxExposureBRL:process.env.MAX_EXPOSURE_BRL||5000,
 stopLossPct:process.env.PAPER_STOP_LOSS_PCT||1,takeProfitPct:process.env.PAPER_TAKE_PROFIT_PCT||2
});
const swingIntervalMs=Math.max(60000,Number(process.env.SWING_INTERVAL_MS||300000));
const swingEngine=new SwingEngine({client,assets,intervalMs:swingIntervalMs});
let pool=null,paperTrader=null,swingPaperTrader=null,databaseError=null;
const engineLoop={running:false,lastStartedAt:null,lastSuccessAt:null,lastError:null};
const swingLoop={running:false,lastStartedAt:null,lastSuccessAt:null,lastError:null};
try{
 pool=createPool(process.env.DATABASE_URL||'');
 paperTrader=new PaperTrader({pool,assets,stopLossPct:process.env.PAPER_STOP_LOSS_PCT||1,feeRatePerSide:process.env.PAPER_FEE_RATE_PER_SIDE||0.001});
 swingPaperTrader=new SwingPaperTrader({pool,fxProvider:()=>paperTrader.getFxRate()});
}catch(e){databaseError=e.message;}
async function runCycle(){
 if(engineLoop.running)return;
 engineLoop.running=true;
 engineLoop.lastStartedAt=new Date().toISOString();
 try{
  await engine.runOnce();
  if(!paperTrader)throw new Error(databaseError||'DATABASE_URL não configurada.');
  await paperTrader.runOnce(engine.getStatus().assets||{});
  engineLoop.lastSuccessAt=new Date().toISOString();
  engineLoop.lastError=null;
 }catch(e){
  engineLoop.lastError=e.message;
  throw e;
 }finally{engineLoop.running=false;}
}
async function runSwingCycle(){
 if(swingLoop.running)return;
 swingLoop.running=true;
 swingLoop.lastStartedAt=new Date().toISOString();
 try{
  await swingEngine.runOnce();
  if(!swingPaperTrader)throw new Error(databaseError||'Banco PAPER não configurado.');
  await swingPaperTrader.runOnce(swingEngine.getStatus().assets||{});
  swingLoop.lastSuccessAt=new Date().toISOString();
  swingLoop.lastError=null;
 }catch(e){
  swingLoop.lastError=e.message;
  throw e;
 }finally{swingLoop.running=false;}
}
function publicStatus(){
 const s=engine.getStatus();
 const {balance,botXrpAvailable,...safe}=s;
 return {...safe,balanceAvailable:false};
}
const requireReadToken=createReadTokenMiddleware();

app.get('/api/health',async(_req,res)=>{
 let db=false;
 try{if(pool){await pool.query('SELECT 1');db=true;}}catch(e){databaseError=e.message;}
 const marketConnected=engine.getStatus().connected;
 const cycleFresh=!!engineLoop.lastSuccessAt&&(Date.now()-Date.parse(engineLoop.lastSuccessAt)<120000);
 const swingFresh=!!swingLoop.lastSuccessAt&&(Date.now()-Date.parse(swingLoop.lastSuccessAt)<swingIntervalMs*3);
 const ok=db&&marketConnected&&cycleFresh&&swingFresh&&!engineLoop.lastError&&!swingLoop.lastError;
 res.status(ok?200:503).json({ok,service:'MaxIncome',mode:'PAPER',bybitEnvironment,marketDataEnvironment:'BYBIT MAINNET',marketConnected,databaseConnected:db,engineLoop:{...engineLoop},swingLoop:{...swingLoop},orderExecutionEnabled:false,databaseError:db?null:databaseError,timestamp:new Date().toISOString()});
});
app.get('/api/status',(_req,res)=>res.json(publicStatus()));
app.get('/api/radar/signals',async(req,res)=>{try{res.set('Cache-Control','no-store');res.json(await getSignals(req.query.refresh==='1'));}catch(e){res.status(503).json({error:e.message,provider:'Binance Spot public market data'});}});
app.get('/api/maxincome-ai/backtest',async(req,res)=>{
 try{
  res.set('Cache-Control','no-store');
  const symbol=String(req.query.symbol||'BTCUSDT').toUpperCase();
  const days=Number(req.query.days||30);
  const capitalBRL=Number(req.query.capitalBRL||300);
  if(!Number.isFinite(capitalBRL)||capitalBRL<=0||capitalBRL>1000000)throw new TypeError('Capital em reais inválido.');
  const [candles,usdtBrl]=await Promise.all([
   fetchClosedCandles(symbol,'15m',days),
   fetchUsdtBrl()
  ]);
  const startingCapital=capitalBRL/usdtBrl;
  const report=backtestMaxIncomeAI(candles,{startingCapital});
  res.json({symbol,interval:'15m',days,candleCount:candles.length,capitalBRL,usdtBrl,startingCapitalUSDT:startingCapital,report,executionEnabled:false,mode:'RESEARCH_BACKTEST_ONLY'});
 }catch(e){res.status(400).json({error:e.message,executionEnabled:false});}
});
app.get('/api/aguia-analysis',async(req,res)=>{
 try{
  res.set('Cache-Control','no-store');
  const symbol=String(req.query.symbol||'EURUSD').toUpperCase();
  const candles=await fetchPublicCandles(symbol);
  const report=analyzeCandles(candles,symbol);
  res.json({...report,candleCount:candles.length,executionEnabled:false});
 }catch(e){res.status(400).json({error:e.message,executionEnabled:false});}
});
app.get('/api/paper/performance',requireReadToken,async(_req,res)=>{
 try{if(!paperTrader)return res.status(503).json({error:databaseError||'Banco não configurado.'});res.json(await paperTrader.getPerformance());}
 catch(e){res.status(503).json({error:'Relatório de desempenho indisponível.',detail:e.message});}
});
app.get('/api/paper/status',requireReadToken,async(_req,res)=>{
 try{if(!paperTrader)return res.status(503).json({error:databaseError||'Banco não configurado.'});res.json(await paperTrader.getStatus());}
 catch(e){res.status(503).json({error:'Não foi possível ler o estado PAPER.',detail:e.message});}
});
app.get('/api/swing/status',requireReadToken,async(_req,res)=>{
 try{
  if(!swingPaperTrader)return res.status(503).json({error:databaseError||'Banco PAPER não configurado.'});
  res.json({...swingEngine.getStatus(),paper:await swingPaperTrader.getStatus()});
 }catch(e){res.status(503).json({error:'Estado Swing PAPER indisponível.',detail:e.message});}
});
app.get('/api/refresh',requireReadToken,async(_req,res)=>{
 try{
  if(!paperTrader)return res.status(503).json({error:databaseError||'Banco não configurado.',databaseConnected:false,orderExecutionEnabled:false});
  res.json({...publicStatus(),paper:await paperTrader.getStatus(),swing:{...swingEngine.getStatus(),paper:await swingPaperTrader.getStatus()}});
 }catch(e){res.status(503).json({error:'Estado PAPER indisponível.',detail:e.message,databaseConnected:false,orderExecutionEnabled:false});}
});
app.get('/api/execution/preflight',requireReadToken,async(_req,res)=>{
 try{
  if(bybitEnvironment!=='testnet')return res.status(409).json({error:'Pré-operação privada disponível somente na Bybit Testnet.',orderExecutionEnabled:false});
  if(!process.env.BYBIT_API_KEY||!process.env.BYBIT_SECRET_KEY)return res.status(503).json({error:'Configure BYBIT_API_KEY e BYBIT_SECRET_KEY no Render para a consulta privada Testnet.',orderExecutionEnabled:false});
  res.json({...await executionGateway.getPreflight(assets),orderExecutionEnabled:false});
 }catch(e){res.status(503).json({error:'Verificação de pré-operação indisponível.',detail:e.message,orderExecutionEnabled:false});}
});
app.get('/api/balance',requireReadToken,async(_req,res)=>{
 return res.status(410).json({error:'Consulta privada de carteira desativada no simulador PAPER.'});
});
app.get('/radar',(req,res)=>res.sendFile(path.join(__dirname,'public','maxincome-aguia.html')));
app.get('/maxincome-ai',(req,res)=>res.sendFile(path.join(__dirname,'public','maxincome-aguia.html')));
app.get('/maxincome-backtest',(req,res)=>res.sendFile(path.join(__dirname,'public','maxincome-ai.html')));
app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(port,'0.0.0.0',async()=>{
 console.log('MaxIncome 2.0 iniciado em PAPER. Execução real desabilitada.');
 const interval=Math.max(15000,Number(process.env.ENGINE_INTERVAL_MS||30000));
 const cycle=async()=>{try{await runCycle();}catch(e){console.error('[Motor Day Trade PAPER]',e.message);}};
 const swingCycle=async()=>{try{await runSwingCycle();}catch(e){console.error('[Motor Swing PAPER]',e.message);}};
 await Promise.all([cycle(),swingCycle()]);
 setInterval(cycle,interval);
 setInterval(swingCycle,swingIntervalMs);
});

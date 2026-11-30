# MaxIncome Radar — análise independente para Águia Broker

## Escopo
- Análise manual-only dos ativos de mercado aberto EUR/USD, EUR/CAD, AUD/CAD, BTC/USD e ETH/USD.
- Dados públicos Yahoo Finance Chart, candles M15; confirmação de tendência H1 agregada de M15.
- Não conecta à conta Águia, não usa credenciais, não envia ordens, não opera OTC nem sintéticos.
- O feed público pode diferir da cotação executável da Águia. Confirme o preço, o payout e a vela na própria plataforma antes de qualquer decisão.
- A integração não é autorizada pela Águia; seus termos vedam automação/script não autorizado dentro da plataforma. O app é separado e não automatiza a corretora.

## Estratégia transparente de pesquisa
- EMA20/EMA50 em M15 e H1.
- RSI14 com zonas de momentum (CALL 52–68, PUT 32–48).
- Candle de força, rompimento de máxima/mínima dos 48 candles anteriores.
- Volume somente quando o feed realmente fornece volume confiável; Forex pode não ter.
- Penalização perto de suporte/resistência e bloqueio por volatilidade.
- Score mínimo 7; conflito ou falta de confirmação resulta em AGUARDAR.
- Nenhuma regra é garantia de resultado nem reprodução do JR Index proprietário.

## API
GET /api/aguia-analysis?symbol=EURUSD
Símbolos: EURUSD, EURCAD, AUDCAD, BTCUSD, ETHUSD.

## Testes
`node --test test/maxincome-aguia-analysis.test.js`

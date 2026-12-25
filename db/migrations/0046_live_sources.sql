-- 0046: every shipped symbol on a live, keyless market source (owner's request 2026-12-12).
-- GBPUSD and USDJPY move to Hyperliquid (GBP, JPY), gold from the PAXG token to the Binance gold futures (XAUUSDT, the
-- spot gold price), US crude to the Binance WTI futures (CLUSDT). They and the three Binance coins that were off
-- (ADA, LTC, AVAX) are switched on. Only rows nobody changed since 0031 / 0012 are touched; staff can still change or
-- switch off any of them on the Markets page.
UPDATE market_symbols SET provider = 'hyperliquid', source_symbol = 'GBP', enabled = true, updated_at = now()
 WHERE symbol = 'GBPUSD' AND provider = 'tradermade' AND source_symbol = 'GBPUSD';
UPDATE market_symbols SET provider = 'hyperliquid', source_symbol = 'JPY', enabled = true, updated_at = now()
 WHERE symbol = 'USDJPY' AND provider = 'tradermade' AND source_symbol = 'USDJPY';
UPDATE market_symbols SET provider = 'binance_futures', source_symbol = 'CLUSDT', enabled = true, updated_at = now()
 WHERE symbol = 'USOIL' AND provider = 'tradermade' AND source_symbol = 'OIL';
UPDATE market_symbols SET provider = 'binance_futures', source_symbol = 'XAUUSDT', updated_at = now()
 WHERE symbol = 'XAUUSD' AND provider = 'binance' AND source_symbol = 'PAXGUSDT';
UPDATE market_symbols SET enabled = true, updated_at = now()
 WHERE symbol IN ('ADAUSD', 'LTCUSD', 'AVAXUSD') AND provider = 'binance' AND enabled = false;

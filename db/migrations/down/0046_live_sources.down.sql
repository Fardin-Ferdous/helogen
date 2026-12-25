-- Undo 0046: back to the TraderMade names (switched off) and gold from the PAXG token. The three coins stay as staff left them.
UPDATE market_symbols SET provider = 'tradermade', source_symbol = 'GBPUSD', enabled = false, updated_at = now()
 WHERE symbol = 'GBPUSD' AND provider = 'hyperliquid' AND source_symbol = 'GBP';
UPDATE market_symbols SET provider = 'tradermade', source_symbol = 'USDJPY', enabled = false, updated_at = now()
 WHERE symbol = 'USDJPY' AND provider = 'hyperliquid' AND source_symbol = 'JPY';
UPDATE market_symbols SET provider = 'tradermade', source_symbol = 'OIL', enabled = false, updated_at = now()
 WHERE symbol = 'USOIL' AND provider = 'binance_futures' AND source_symbol = 'CLUSDT';
UPDATE market_symbols SET provider = 'binance', source_symbol = 'PAXGUSDT', updated_at = now()
 WHERE symbol = 'XAUUSD' AND provider = 'binance_futures' AND source_symbol = 'XAUUSDT';

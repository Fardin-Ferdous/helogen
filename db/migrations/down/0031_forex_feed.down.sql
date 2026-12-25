-- Undo 0031: point the three symbols back at the old practice source name (still switched off, still no price).
UPDATE market_symbols SET provider = 'demo', updated_at = now()
 WHERE provider = 'tradermade' AND symbol IN ('GBPUSD', 'USDJPY') AND source_symbol = symbol;
UPDATE market_symbols SET provider = 'demo', source_symbol = 'USOIL', updated_at = now()
 WHERE provider = 'tradermade' AND symbol = 'USOIL' AND source_symbol = 'OIL';

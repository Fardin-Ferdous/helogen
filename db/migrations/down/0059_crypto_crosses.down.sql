-- Undo 0059: market symbols are never deleted (0012), so the two crosses are switched off instead.
UPDATE market_symbols SET enabled = false, updated_at = now() WHERE symbol IN ('BTCUSDT', 'ETHBTC') AND updated_by IS NULL;

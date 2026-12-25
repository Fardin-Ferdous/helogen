-- Undo 0055: market symbols are never deleted (0012), so the four metals are switched off instead.
UPDATE market_symbols SET enabled = false, updated_at = now() WHERE symbol IN ('XAGUSD', 'XPTUSD', 'XPDUSD', 'XCUUSD') AND updated_by IS NULL;

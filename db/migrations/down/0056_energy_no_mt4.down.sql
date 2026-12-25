-- Undo 0056: MT4 allowed again for new accounts; the two energy symbols switched off (symbols are never deleted).
ALTER TABLE trading_accounts DROP CONSTRAINT trading_accounts_platform_check;
ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_platform_check CHECK (platform IN ('helogen', 'mt5', 'mt4'));
UPDATE market_symbols SET enabled = false, updated_at = now() WHERE symbol IN ('UKOIL', 'XNGUSD') AND updated_by IS NULL;

-- 0019: accounts can run on the Helogen Terminal (web) as well as MT5 / MT4 (new Create account flow, 2026-12-08).
ALTER TABLE trading_accounts DROP CONSTRAINT IF EXISTS trading_accounts_platform_check;
ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_platform_check CHECK (platform IN ('helogen', 'mt5', 'mt4'));

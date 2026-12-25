-- 0056 (owner, 2026-12-13):
--  1. More energy on the same live, keyless source as US crude (Binance USD-M futures book ticker): Brent crude (UKOIL,
--     source BZUSDT) and natural gas (XNGUSD, source NATGASUSDT). Contract sizes from the trading defaults (Brent
--     1,000 barrels; natural gas 10,000 MMBtu). Staff can change or switch them off on the Markets page.
--  2. MetaTrader 4 is gone: no new MT4 account can be opened (there are none). Account types keep their stored list
--     (changes there need an admin-approved request); the code ignores "mt4" in it.
INSERT INTO market_symbols (symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order) VALUES
  ('UKOIL',  'Brent Crude Oil',            'energy', 'binance_futures', 'BZUSDT',     2, 0, 3, true, 'open', 310),
  ('XNGUSD', 'Natural Gas / US Dollar',    'energy', 'binance_futures', 'NATGASUSDT', 3, 0, 3, true, 'open', 320)
ON CONFLICT (symbol) DO NOTHING;

ALTER TABLE trading_accounts DROP CONSTRAINT trading_accounts_platform_check;
ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_platform_check CHECK (platform IN ('helogen', 'mt5'));

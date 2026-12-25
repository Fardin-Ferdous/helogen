-- 0059: ETH/BTC and BTC/USDT for the terminal's instrument tabs (owner's screenshot 2026-12-13). Live prices from the
-- Binance public book ticker (no key), like the other crypto. They are shown as chart-only (trade_mode close_only):
-- the trading contract converts profit only when the quote currency is the account currency or the base, so a USD
-- account cannot hold BTC- or USDT-quoted trades, and the server refuses new orders on them. Staff can switch them off
-- on Markets; opening them for trading needs BTC or USDT accounts first.
INSERT INTO market_symbols (symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order) VALUES
  ('BTCUSDT', 'Bitcoin / Tether',   'crypto', 'binance', 'BTCUSDT', 2, 0, 0, true, 'close_only', 15),
  ('ETHBTC',  'Ethereum / Bitcoin', 'crypto', 'binance', 'ETHBTC',  5, 0, 0, true, 'close_only', 25)
ON CONFLICT (symbol) DO NOTHING;

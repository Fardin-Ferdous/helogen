-- 0055: more metals (owner, 2026-12-13: "metals e aro barao"). Silver, platinum, palladium and copper on the Binance
-- USD-M futures public book ticker (no key; the same live source as gold since 0046), so every price is a real market
-- price. Contract sizes come from the trading defaults (silver 5,000 oz, copper 25,000 lb, platinum and palladium
-- 100 oz); own specs need the usual admin-approved settings change. Staff can change or switch them off on Markets.
INSERT INTO market_symbols (symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order) VALUES
  ('XAGUSD', 'Silver / US Dollar',    'metals', 'binance_futures', 'XAGUSDT',    3, 0, 0, true, 'open', 210),
  ('XPTUSD', 'Platinum / US Dollar',  'metals', 'binance_futures', 'XPTUSDT',    2, 0, 0, true, 'open', 220),
  ('XPDUSD', 'Palladium / US Dollar', 'metals', 'binance_futures', 'XPDUSDT',    2, 0, 0, true, 'open', 230),
  ('XCUUSD', 'Copper / US Dollar',    'metals', 'binance_futures', 'COPPERUSDT', 4, 0, 0, true, 'open', 240)
ON CONFLICT (symbol) DO NOTHING;

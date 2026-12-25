-- 0051_market_bars: chart history for the trading terminal (owner's final brief, 2026-12-12: real candles only).
--
-- Until now the one-minute bars lived only in each site process's memory: 6 hours at most, lost on every restart,
-- and with gaps whenever nobody had the terminal open (bars were built only from prices someone asked for). The
-- trade worker now records the customer bid bars from the live feed here, so every chart has a day of real history.
-- Display only: no order, balance or margin check ever reads this table. Bars are kept 14 days (the worker prunes).
-- `digits` is stored with each bar: if staff change a symbol's digits, older bars (other scale) are simply not shown.
CREATE TABLE market_bars (
  symbol  text        NOT NULL REFERENCES market_symbols(symbol) ON DELETE CASCADE,
  t       timestamptz NOT NULL CHECK (mod(extract(epoch FROM t)::numeric, 60) = 0),
  digits  smallint    NOT NULL CHECK (digits BETWEEN 0 AND 8),
  o       bigint      NOT NULL,
  h       bigint      NOT NULL,
  l       bigint      NOT NULL,
  c       bigint      NOT NULL,
  CONSTRAINT market_bars_shape CHECK (l > 0 AND l <= o AND l <= c AND h >= o AND h >= c),
  PRIMARY KEY (symbol, t)
);

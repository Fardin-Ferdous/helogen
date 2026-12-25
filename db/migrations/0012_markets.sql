-- 0012_markets: live prices (Phase 10, step 5). Which symbols customers see, where each price comes from (a pluggable
-- provider: Binance first), the extra spread (markup) per symbol, and the trading switches — all set in the Admin CMS.
-- Every change goes, in the same database call, into an append-only history (who, when, before, after, reason).

CREATE TABLE market_symbols (
  symbol            text PRIMARY KEY CHECK (symbol ~ '^[A-Z0-9]{3,12}$'),
  name              text NOT NULL CHECK (length(name) BETWEEN 2 AND 60 AND name !~ '[<>]'),
  category          text NOT NULL CHECK (category IN ('crypto', 'forex', 'metals', 'energy', 'indices', 'stocks')),
  provider          text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  source_symbol     text NOT NULL CHECK (source_symbol ~ '^[A-Z0-9]{2,20}$'),
  digits            smallint NOT NULL CHECK (digits BETWEEN 0 AND 8),
  markup_points     integer NOT NULL DEFAULT 0 CHECK (markup_points BETWEEN 0 AND 100000000),
  min_spread_points integer NOT NULL DEFAULT 0 CHECK (min_spread_points BETWEEN 0 AND 100000000),
  enabled           boolean NOT NULL DEFAULT false,         -- shown to customers
  trade_mode        text NOT NULL DEFAULT 'open' CHECK (trade_mode IN ('open', 'close_only', 'paused')),
  sort_order        integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 10000),
  updated_by        uuid REFERENCES staff_users(id) ON DELETE RESTRICT,   -- NULL only for the rows shipped below
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- One row: the switches for the whole market.
CREATE TABLE market_settings (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  trading_paused  boolean NOT NULL DEFAULT false,
  pause_reason    text CHECK (pause_reason IS NULL OR length(pause_reason) BETWEEN 3 AND 300),
  stale_after_ms  integer NOT NULL DEFAULT 5000 CHECK (stale_after_ms BETWEEN 2000 AND 60000),
  max_jump_bp     integer NOT NULL DEFAULT 1000 CHECK (max_jump_bp BETWEEN 50 AND 5000),  -- 1000 bp = 10 % in one tick
  updated_by      uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_pause_needs_reason CHECK (NOT trading_paused OR pause_reason IS NOT NULL)
);
INSERT INTO market_settings (id) VALUES (true);

CREATE TABLE market_history (
  id        bigserial PRIMARY KEY,
  target    text NOT NULL,             -- a symbol, or 'settings'
  old_row   jsonb,                     -- NULL = the symbol was added
  new_row   jsonb NOT NULL,
  reason    text CHECK (reason IS NULL OR length(reason) <= 300),
  staff_id  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX market_history_target ON market_history (target, id DESC);

CREATE FUNCTION market_history_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'market history is append-only' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER market_history_append_only BEFORE UPDATE OR DELETE ON market_history
  FOR EACH ROW EXECUTE FUNCTION market_history_append_only();

-- Symbols are switched off, never deleted (their history and later their trades point at them).
CREATE FUNCTION market_symbols_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a market symbol cannot be deleted; switch it off' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER market_symbols_no_delete BEFORE DELETE ON market_symbols FOR EACH ROW EXECUTE FUNCTION market_symbols_no_delete();

-- Add or change a symbol and write its history, in one call. Returns false when nothing changed.
CREATE FUNCTION market_symbol_save(p jsonb, p_staff uuid, p_reason text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE old jsonb; neu jsonb;
BEGIN
  SELECT to_jsonb(s) - 'updated_by' - 'updated_at' INTO old FROM market_symbols s WHERE symbol = p->>'symbol' FOR UPDATE;
  INSERT INTO market_symbols AS m (symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order, updated_by, updated_at)
  VALUES (p->>'symbol', p->>'name', p->>'category', p->>'provider', p->>'source_symbol', (p->>'digits')::smallint, (p->>'markup_points')::int,
          (p->>'min_spread_points')::int, (p->>'enabled')::boolean, p->>'trade_mode', (p->>'sort_order')::int, p_staff, now())
  ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, provider = EXCLUDED.provider,
    source_symbol = EXCLUDED.source_symbol, digits = EXCLUDED.digits, markup_points = EXCLUDED.markup_points,
    min_spread_points = EXCLUDED.min_spread_points, enabled = EXCLUDED.enabled, trade_mode = EXCLUDED.trade_mode,
    sort_order = EXCLUDED.sort_order, updated_by = EXCLUDED.updated_by, updated_at = now()
  WHERE (m.name, m.category, m.provider, m.source_symbol, m.digits, m.markup_points, m.min_spread_points, m.enabled, m.trade_mode, m.sort_order)
    IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.provider, EXCLUDED.source_symbol, EXCLUDED.digits, EXCLUDED.markup_points,
                      EXCLUDED.min_spread_points, EXCLUDED.enabled, EXCLUDED.trade_mode, EXCLUDED.sort_order)
  RETURNING to_jsonb(m) - 'updated_by' - 'updated_at' INTO neu;
  IF neu IS NULL THEN RETURN false; END IF;
  INSERT INTO market_history (target, old_row, new_row, reason, staff_id) VALUES (p->>'symbol', old, neu, p_reason, p_staff);
  RETURN true;
END $$;

CREATE FUNCTION market_settings_save(p_paused boolean, p_reason text, p_stale integer, p_jump integer, p_staff uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE old jsonb; neu jsonb;
BEGIN
  SELECT to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' INTO old FROM market_settings s WHERE id FOR UPDATE;
  UPDATE market_settings AS m SET trading_paused = p_paused, pause_reason = CASE WHEN p_paused THEN p_reason END,
    stale_after_ms = p_stale, max_jump_bp = p_jump, updated_by = p_staff, updated_at = now()
  WHERE id AND (m.trading_paused, m.pause_reason, m.stale_after_ms, m.max_jump_bp)
    IS DISTINCT FROM (p_paused, CASE WHEN p_paused THEN p_reason END, p_stale, p_jump)
  RETURNING to_jsonb(m) - 'id' - 'updated_by' - 'updated_at' INTO neu;
  IF neu IS NULL THEN RETURN false; END IF;
  INSERT INTO market_history (target, old_row, new_row, reason, staff_id) VALUES ('settings', old, neu, p_reason, p_staff);
  RETURN true;
END $$;

-- Shipped symbols. Binance has no true forex majors, so GBPUSD, USDJPY and oil start on the demo provider (development
-- only; the production site never shows demo prices) until a forex provider is added. EURUSD and gold use the closest
-- Binance pairs (EUR/USDT, PAX Gold/USDT). The markup starts at 0: the Admin CMS sets it.
INSERT INTO market_symbols (symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order) VALUES
  ('BTCUSD',  'Bitcoin / US Dollar',        'crypto', 'binance', 'BTCUSDT',  2, 0, 0, true, 'open', 10),
  ('ETHUSD',  'Ethereum / US Dollar',       'crypto', 'binance', 'ETHUSDT',  2, 0, 0, true, 'open', 20),
  ('BNBUSD',  'BNB / US Dollar',            'crypto', 'binance', 'BNBUSDT',  2, 0, 0, true, 'open', 30),
  ('SOLUSD',  'Solana / US Dollar',         'crypto', 'binance', 'SOLUSDT',  2, 0, 0, true, 'open', 40),
  ('XRPUSD',  'XRP / US Dollar',            'crypto', 'binance', 'XRPUSDT',  4, 0, 0, true, 'open', 50),
  ('DOGEUSD', 'Dogecoin / US Dollar',       'crypto', 'binance', 'DOGEUSDT', 5, 0, 0, true, 'open', 60),
  ('ADAUSD',  'Cardano / US Dollar',        'crypto', 'binance', 'ADAUSDT',  4, 0, 0, false, 'open', 70),
  ('LTCUSD',  'Litecoin / US Dollar',       'crypto', 'binance', 'LTCUSDT',  2, 0, 0, false, 'open', 80),
  ('EURUSD',  'Euro / US Dollar',           'forex',  'binance', 'EURUSDT',  5, 0, 0, true, 'open', 100),
  ('GBPUSD',  'British Pound / US Dollar',  'forex',  'demo',    'GBPUSD',   5, 0, 3, true, 'open', 110),
  ('USDJPY',  'US Dollar / Japanese Yen',   'forex',  'demo',    'USDJPY',   3, 0, 3, true, 'open', 120),
  ('XAUUSD',  'Gold / US Dollar',           'metals', 'binance', 'PAXGUSDT', 2, 0, 0, true, 'open', 200),
  ('USOIL',   'Crude Oil',                  'energy', 'demo',    'USOIL',    2, 0, 3, true, 'open', 300);

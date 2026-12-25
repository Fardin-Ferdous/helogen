-- 0027: contract specifications per symbol (platform brief, Step 3, 2026-12-08).
-- Contract size (units in one lot), smallest / largest / step volume (centilots: 1 = 0.01 lot) and the highest leverage
-- per symbol. Seeded from the values that were in code (packages/trading/src/contract.ts), so nothing changes today.
-- A symbol without a row uses those code defaults. A trade saves its contract size when it opens (positions.contract_size),
-- so a later change never changes an open trade. Changes need an executed two-person trading_settings request.

CREATE TABLE symbol_specs (
  symbol         text PRIMARY KEY REFERENCES market_symbols(symbol) ON DELETE RESTRICT,
  contract_size  integer NOT NULL CHECK (contract_size BETWEEN 1 AND 1000000),
  min_volume     integer NOT NULL CHECK (min_volume BETWEEN 1 AND 10000),
  max_volume     integer NOT NULL CHECK (max_volume BETWEEN 1 AND 10000),
  volume_step    integer NOT NULL CHECK (volume_step BETWEEN 1 AND 10000),
  max_leverage   integer NOT NULL CHECK (max_leverage BETWEEN 1 AND 3000),
  request_id     uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (min_volume <= max_volume),
  CHECK ((max_volume - min_volume) % volume_step = 0)
);

INSERT INTO symbol_specs (symbol, contract_size, min_volume, max_volume, volume_step, max_leverage)
SELECT symbol,
       CASE WHEN symbol = 'XAGUSD' THEN 5000
            ELSE CASE category WHEN 'crypto' THEN 1 WHEN 'forex' THEN 100000 WHEN 'metals' THEN 100 WHEN 'energy' THEN 1000 ELSE 1 END END,
       1, 10000, 1,
       CASE category WHEN 'crypto' THEN 100 WHEN 'forex' THEN 1000 WHEN 'metals' THEN 500 WHEN 'energy' THEN 200 WHEN 'indices' THEN 200 ELSE 20 END
FROM market_symbols;

CREATE TRIGGER symbol_specs_check BEFORE INSERT OR UPDATE ON symbol_specs FOR EACH ROW EXECUTE FUNCTION settings_change_check('symbol_specs');
CREATE TRIGGER symbol_specs_history AFTER INSERT OR UPDATE ON symbol_specs FOR EACH ROW EXECUTE FUNCTION settings_history_add('symbol_specs', 'symbol');
CREATE TRIGGER symbol_specs_no_delete BEFORE DELETE ON symbol_specs FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER symbol_specs_no_truncate BEFORE TRUNCATE ON symbol_specs FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- 0028: trading sessions and market holidays (platform brief, Step 4, 2026-12-08).
--  * market_sessions: when a market is open each week, per category (crypto, forex, ...) or per symbol (a symbol row wins).
--    windows = list of [start, end) in minutes of the week, UTC, Sunday 00:00 = 0, end at most 10080 (next Sunday 00:00).
--  * market_holidays: whole UTC days a category or symbol is closed (scope 'all' = every market). Switched off, not deleted.
-- Defaults (chosen for the owner, listed in REPORT.md): crypto 24/7; forex Sunday 22:00 to Friday 22:00 UTC; metals,
-- energy and indices Sunday 23:00 to Friday 22:00 UTC with a daily break 22:00-23:00; stocks Monday to Friday 14:30-21:00 UTC.
-- Both tables change only through an executed two-person trading_settings request.

CREATE FUNCTION session_windows_ok(w jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(w) = 'array' AND jsonb_array_length(w) BETWEEN 1 AND 50
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(w) e
      WHERE jsonb_typeof(e) <> 'array' OR jsonb_array_length(e) <> 2
         OR jsonb_typeof(e -> 0) <> 'number' OR jsonb_typeof(e -> 1) <> 'number'
         OR NOT ((e ->> 0) ~ '^\d{1,5}$' AND (e ->> 1) ~ '^\d{1,5}$')
         OR (e ->> 0)::int >= (e ->> 1)::int OR (e ->> 1)::int > 10080)
$$;

CREATE TABLE market_sessions (
  scope       text PRIMARY KEY CHECK (scope IN ('crypto', 'forex', 'metals', 'energy', 'indices', 'stocks') OR scope ~ '^[A-Z0-9]{3,12}$'),
  windows     jsonb NOT NULL CHECK (session_windows_ok(windows)),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO market_sessions (scope, windows) VALUES
  ('crypto',  '[[0, 10080]]'),
  ('forex',   '[[1320, 8520]]'),
  ('metals',  '[[1380, 2760], [2820, 4200], [4260, 5640], [5700, 7080], [7140, 8520]]'),
  ('energy',  '[[1380, 2760], [2820, 4200], [4260, 5640], [5700, 7080], [7140, 8520]]'),
  ('indices', '[[1380, 2760], [2820, 4200], [4260, 5640], [5700, 7080], [7140, 8520]]'),
  ('stocks',  '[[2310, 2700], [3750, 4140], [5190, 5580], [6630, 7020], [8070, 8460]]');

CREATE TABLE market_holidays (
  key         text PRIMARY KEY,
  day         date NOT NULL CHECK (day BETWEEN DATE '2024-01-01' AND DATE '2100-12-31'),
  scope       text NOT NULL CHECK (scope IN ('all', 'crypto', 'forex', 'metals', 'energy', 'indices', 'stocks') OR scope ~ '^[A-Z0-9]{3,12}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  active      boolean NOT NULL DEFAULT true,
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (key = day::text || ':' || scope)
);
CREATE INDEX market_holidays_day ON market_holidays (day) WHERE active;

CREATE TRIGGER market_sessions_check BEFORE INSERT OR UPDATE ON market_sessions FOR EACH ROW EXECUTE FUNCTION settings_change_check('market_sessions');
CREATE TRIGGER market_sessions_history AFTER INSERT OR UPDATE ON market_sessions FOR EACH ROW EXECUTE FUNCTION settings_history_add('market_sessions', 'scope');
CREATE TRIGGER market_sessions_no_delete BEFORE DELETE ON market_sessions FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER market_sessions_no_truncate BEFORE TRUNCATE ON market_sessions FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER market_holidays_check BEFORE INSERT OR UPDATE ON market_holidays FOR EACH ROW EXECUTE FUNCTION settings_change_check('market_holidays');
CREATE TRIGGER market_holidays_history AFTER INSERT OR UPDATE ON market_holidays FOR EACH ROW EXECUTE FUNCTION settings_history_add('market_holidays', 'key');
CREATE TRIGGER market_holidays_no_delete BEFORE DELETE ON market_holidays FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER market_holidays_no_truncate BEFORE TRUNCATE ON market_holidays FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

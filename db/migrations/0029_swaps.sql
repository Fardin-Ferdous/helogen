-- 0029: swap (overnight fee) (platform brief, Step 5, 2026-12-08).
--  * symbol_swaps: yearly rate in basis points of the trade's value at its open price (MT5 "interest, open price"),
--    per category or per symbol (a symbol row wins). Negative = the customer pays, positive = the customer earns.
--    days = weekdays (0 = Sunday) whose 22:00 UTC rollover charges; triple_day = the weekday charged 3 nights.
--  * swap_free: who pays no swap. key 'type:<account type id>' or 'user:<customer id>'. Switched off, not deleted.
--  * swap_rollovers: each rollover the server saw happen (one row per UTC day). Only these days are charged.
--  * position_swaps: one row per trade per rollover (append-only), the amount added to positions.swap_minor. The swap
--    is part of the trade's result and reaches the ledger with it when the trade closes.
-- Defaults (as in the plan the owner saw, listed in REPORT.md): every rate 0 (nobody is charged until staff set real
-- rates from the liquidity provider's sheet); rollover days Mon-Fri with 3 nights on Wednesday (indices and stocks on
-- Friday), crypto every day; Standard and Standard Cent are swap-free.

CREATE TABLE symbol_swaps (
  scope       text PRIMARY KEY CHECK (scope IN ('crypto', 'forex', 'metals', 'energy', 'indices', 'stocks') OR scope ~ '^[A-Z0-9]{3,12}$'),
  long_bp     integer NOT NULL CHECK (long_bp BETWEEN -10000 AND 10000),
  short_bp    integer NOT NULL CHECK (short_bp BETWEEN -10000 AND 10000),
  days        text NOT NULL CHECK (days ~ '^0?1?2?3?4?5?6?$' AND days <> ''),
  triple_day  smallint CHECK (triple_day BETWEEN 0 AND 6),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (triple_day IS NULL OR strpos(days, triple_day::text) > 0)
);
INSERT INTO symbol_swaps (scope, long_bp, short_bp, days, triple_day) VALUES
  ('forex',   0, 0, '12345',   3),
  ('metals',  0, 0, '12345',   3),
  ('energy',  0, 0, '12345',   3),
  ('indices', 0, 0, '12345',   5),
  ('stocks',  0, 0, '12345',   5),
  ('crypto',  0, 0, '0123456', NULL);

CREATE TABLE swap_free (
  key         text PRIMARY KEY CHECK (key ~ '^type:[a-z][a-z0-9_-]{1,30}$' OR key ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  active      boolean NOT NULL DEFAULT true,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO swap_free (key, active, note) VALUES ('type:standard', true, 'Default: no swap on Standard'), ('type:cent', true, 'Default: no swap on Standard Cent');

CREATE TRIGGER symbol_swaps_check BEFORE INSERT OR UPDATE ON symbol_swaps FOR EACH ROW EXECUTE FUNCTION settings_change_check('symbol_swaps');
CREATE TRIGGER symbol_swaps_history AFTER INSERT OR UPDATE ON symbol_swaps FOR EACH ROW EXECUTE FUNCTION settings_history_add('symbol_swaps', 'scope');
CREATE TRIGGER symbol_swaps_no_delete BEFORE DELETE ON symbol_swaps FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER symbol_swaps_no_truncate BEFORE TRUNCATE ON symbol_swaps FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER swap_free_check BEFORE INSERT OR UPDATE ON swap_free FOR EACH ROW EXECUTE FUNCTION settings_change_check('swap_free');
CREATE TRIGGER swap_free_history AFTER INSERT OR UPDATE ON swap_free FOR EACH ROW EXECUTE FUNCTION settings_history_add('swap_free', 'key');
CREATE TRIGGER swap_free_no_delete BEFORE DELETE ON swap_free FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER swap_free_no_truncate BEFORE TRUNCATE ON swap_free FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

ALTER TABLE positions ADD COLUMN swap_minor bigint NOT NULL DEFAULT 0 CHECK (abs(swap_minor) <= 100000000000);

CREATE TABLE swap_rollovers (
  day   date PRIMARY KEY,
  seen  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER swap_rollovers_append_only BEFORE UPDATE OR DELETE ON swap_rollovers FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER swap_rollovers_no_truncate BEFORE TRUNCATE ON swap_rollovers FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

CREATE TABLE position_swaps (
  position_id   uuid NOT NULL REFERENCES positions(id) ON DELETE RESTRICT,
  day           date NOT NULL REFERENCES swap_rollovers(day) ON DELETE RESTRICT,
  amount_minor  bigint NOT NULL CHECK (abs(amount_minor) <= 10000000000),
  nights        smallint NOT NULL CHECK (nights BETWEEN 0 AND 3),
  rate_bp       integer NOT NULL CHECK (rate_bp BETWEEN -10000 AND 10000),
  reason        text NOT NULL CHECK (reason IN ('charged', 'swap_free', 'no_rollover')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (position_id, day),
  CHECK (reason = 'charged' OR amount_minor = 0)
);
CREATE TRIGGER position_swaps_append_only BEFORE UPDATE OR DELETE ON position_swaps FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER position_swaps_no_truncate BEFORE TRUNCATE ON position_swaps FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- 0033: A-book / B-book (Step 9).
--  * routing_rules: which book a new REAL trade goes to. 'b' = Helogen takes the other side (as before), 'a' = the
--    trade is copied to the liquidity provider (LP). Scopes, most specific first: user:<customer id>, group:<pricing
--    group>, symbol:<SYMBOL>, default. Two-person changes, history kept, never deleted (switched off instead).
--  * positions.book: fixed when the trade opens. Demo trades are always 'b'. Only B-book trades count towards the house
--    limit (an A-book trade is covered at the LP).
--  * lp_orders: the LP orders for A-book trades (one to open, one to close), written in the SAME statement as the trade
--    opens or closes, then sent by the trade worker (outbox style: the LP order id is the idempotency key, a repeat send
--    is ignored). State machine: pending → filled | rejected | failed. Nothing about the customer's own trade waits for it.
-- Default (listed in REPORT.md): everything B-book, as before.

CREATE TABLE routing_rules (
  scope       text PRIMARY KEY CHECK (scope = 'default' OR scope ~ '^symbol:[A-Z0-9]{3,12}$' OR scope ~ '^group:[a-z0-9][a-z0-9_-]{1,39}$'
                                      OR scope ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  book        text NOT NULL CHECK (book IN ('a', 'b')),
  active      boolean NOT NULL DEFAULT true,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (scope <> 'default' OR active)
);
INSERT INTO routing_rules (scope, book, note) VALUES ('default', 'b', 'Default: Helogen takes the other side of every trade');
CREATE TRIGGER routing_rules_check BEFORE INSERT OR UPDATE ON routing_rules FOR EACH ROW EXECUTE FUNCTION settings_change_check('routing_rules');
CREATE TRIGGER routing_rules_history AFTER INSERT OR UPDATE ON routing_rules FOR EACH ROW EXECUTE FUNCTION settings_history_add('routing_rules', 'scope');
CREATE TRIGGER routing_rules_no_delete BEFORE DELETE ON routing_rules FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER routing_rules_no_truncate BEFORE TRUNCATE ON routing_rules FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

ALTER TABLE positions ADD COLUMN book text NOT NULL DEFAULT 'b' CHECK (book IN ('a', 'b'));
ALTER TABLE positions ADD CONSTRAINT positions_demo_b_book CHECK (account_kind = 'real' OR book = 'b');
CREATE FUNCTION position_book_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.book IS DISTINCT FROM OLD.book THEN RAISE EXCEPTION 'a trade''s book is fixed when it opens' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER positions_book_fixed BEFORE UPDATE OF book ON positions FOR EACH ROW EXECUTE FUNCTION position_book_fixed();
DROP INDEX positions_open_symbol;
CREATE INDEX positions_open_symbol ON positions (symbol, book) WHERE status = 'open';

CREATE TABLE lp_orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id       uuid NOT NULL REFERENCES positions(id) ON DELETE RESTRICT,
  leg               text NOT NULL CHECK (leg IN ('open', 'close')),
  symbol            text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{3,12}$'),
  side              text NOT NULL CHECK (side IN ('buy', 'sell')),
  volume_centilots  integer NOT NULL CHECK (volume_centilots BETWEEN 1 AND 10000),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'filled', 'rejected', 'failed')),
  provider          text CHECK (provider IS NULL OR provider ~ '^[a-z][a-z0-9_-]{1,30}$'),
  lp_ref            text CHECK (lp_ref IS NULL OR length(lp_ref) <= 100),
  fill_price        text CHECK (fill_price IS NULL OR fill_price ~ '^\d{1,12}(\.\d{1,12})?$'),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  last_error        text CHECK (last_error IS NULL OR length(last_error) <= 200),
  next_try_at       timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  done_at           timestamptz,
  UNIQUE (position_id, leg),
  CHECK ((status = 'filled') = (fill_price IS NOT NULL AND lp_ref IS NOT NULL AND provider IS NOT NULL)),
  CHECK ((status = 'pending') = (done_at IS NULL))
);
CREATE INDEX lp_orders_pending ON lp_orders (next_try_at) WHERE status = 'pending';

CREATE FUNCTION lp_order_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.position_id, NEW.leg, NEW.symbol, NEW.side, NEW.volume_centilots, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.position_id, OLD.leg, OLD.symbol, OLD.side, OLD.volume_centilots, OLD.created_at) THEN
    RAISE EXCEPTION 'an LP order''s terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'a finished LP order cannot change' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lp_orders_check BEFORE UPDATE ON lp_orders FOR EACH ROW EXECUTE FUNCTION lp_order_check();
CREATE TRIGGER lp_orders_no_delete BEFORE DELETE ON lp_orders FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER lp_orders_no_truncate BEFORE TRUNCATE ON lp_orders FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Only A-book trades of real accounts get LP orders, and they copy the trade (open) or undo it (close).
CREATE FUNCTION lp_order_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  SELECT book, account_kind, symbol, side, volume_centilots INTO p FROM positions WHERE id = NEW.position_id;
  IF NOT FOUND OR p.book <> 'a' OR p.account_kind <> 'real' OR p.symbol <> NEW.symbol OR p.volume_centilots <> NEW.volume_centilots
     OR NEW.side <> (CASE WHEN NEW.leg = 'open' THEN p.side WHEN p.side = 'buy' THEN 'sell' ELSE 'buy' END) OR NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'LP orders only copy or undo an A-book real trade' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lp_orders_insert BEFORE INSERT ON lp_orders FOR EACH ROW EXECUTE FUNCTION lp_order_insert_check();

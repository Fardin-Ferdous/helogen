-- 0018_pending_orders: Buy/Sell Limit and Stop orders in the Helogen terminal (owner 2026-12-08).
--
-- A pending order waits for the server's price to reach its level; the trade worker then opens a normal market
-- position through @halcyon/trading (same checks: NID gate, margin, house cap, ledger) with the idempotency key
-- 'pend-<order id>', so a fill can never open two trades. Rules enforced by the database:
--  - the order belongs to one active account of its owner;
--  - state machine (CLAUDE.md 12): pending -> filled | cancelled | failed, nothing else; once done, nothing changes;
--  - what was ordered (symbol, side, kind, volume, level) never changes; only SL/TP while pending;
--  - every placement has its own unique idempotency key (CLAUDE.md 3); rows are never deleted.

CREATE TABLE pending_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket              bigint NOT NULL UNIQUE DEFAULT nextval('position_tickets'),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  trading_account_id  uuid NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  symbol              text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{3,12}$'),
  side                text NOT NULL CHECK (side IN ('buy', 'sell')),
  kind                text NOT NULL CHECK (kind IN ('limit', 'stop')),
  volume_centilots    integer NOT NULL CHECK (volume_centilots BETWEEN 1 AND 10000),
  digits              smallint NOT NULL CHECK (digits BETWEEN 0 AND 8),
  price_points        bigint NOT NULL CHECK (price_points > 0),
  stop_loss_points    bigint CHECK (stop_loss_points IS NULL OR stop_loss_points > 0),
  take_profit_points  bigint CHECK (take_profit_points IS NULL OR take_profit_points > 0),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'filled', 'cancelled', 'failed')),
  place_key           text NOT NULL UNIQUE CHECK (length(place_key) BETWEEN 8 AND 200),
  position_id         uuid REFERENCES positions(id) ON DELETE RESTRICT,
  failure_reason      text CHECK (failure_reason IS NULL OR failure_reason ~ '^[a-zA-Z_]{2,30}$'),
  created_at          timestamptz NOT NULL DEFAULT now(),
  done_at             timestamptz,
  CHECK ((status = 'pending') = (done_at IS NULL)),
  CHECK ((status = 'filled') = (position_id IS NOT NULL)),
  CHECK ((status = 'failed') = (failure_reason IS NOT NULL))
);
CREATE INDEX pending_orders_waiting ON pending_orders (symbol) WHERE status = 'pending';
CREATE INDEX pending_orders_account ON pending_orders (trading_account_id, created_at DESC);

CREATE FUNCTION pending_order_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT user_id, status INTO a FROM trading_accounts WHERE id = NEW.trading_account_id;
  IF NOT FOUND OR a.user_id <> NEW.user_id OR a.status <> 'active' THEN
    RAISE EXCEPTION 'pending order must belong to an active account of its owner' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'a pending order starts pending' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pending_orders_insert BEFORE INSERT ON pending_orders FOR EACH ROW EXECUTE FUNCTION pending_order_insert_check();

CREATE FUNCTION pending_order_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'a finished pending order cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.ticket, NEW.user_id, NEW.trading_account_id, NEW.symbol, NEW.side, NEW.kind, NEW.volume_centilots, NEW.digits,
      NEW.price_points, NEW.place_key, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.ticket, OLD.user_id, OLD.trading_account_id, OLD.symbol, OLD.side, OLD.kind, OLD.volume_centilots, OLD.digits,
      OLD.price_points, OLD.place_key, OLD.created_at) THEN
    RAISE EXCEPTION 'pending order terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pending_orders_update BEFORE UPDATE ON pending_orders FOR EACH ROW EXECUTE FUNCTION pending_order_update_check();
CREATE FUNCTION pending_orders_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'pending orders are never deleted' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER pending_orders_no_delete BEFORE DELETE ON pending_orders FOR EACH ROW EXECUTE FUNCTION pending_orders_no_delete();
CREATE TRIGGER pending_orders_no_truncate BEFORE TRUNCATE ON pending_orders FOR EACH STATEMENT EXECUTE FUNCTION pending_orders_no_delete();

-- An account with waiting orders cannot be archived.
CREATE FUNCTION account_archive_pending_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'archived' AND OLD.status = 'active' AND EXISTS (SELECT 1 FROM pending_orders o WHERE o.trading_account_id = NEW.id AND o.status = 'pending') THEN
    RAISE EXCEPTION 'cancel the pending orders on this account first' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_accounts_archive_pending BEFORE UPDATE OF status ON trading_accounts FOR EACH ROW EXECUTE FUNCTION account_archive_pending_check();

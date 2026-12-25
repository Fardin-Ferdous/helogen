-- 0035: payouts (platform brief, Step 11, 2026-12-09).
-- A withdrawal says how much leaves which account; a payout is how the money actually reaches the customer: one per
-- withdrawal, through a payout provider for its channel (bank, card, bKash, Nagad, crypto).
--  * The payout row is written by the database the moment a withdrawal with a payout channel is approved (outbox).
--  * A worker sends it with the payout id as the idempotency key, then reads the result back from the provider
--    (webhooks only wake it up; their body is never trusted).
--  * Order on success: payout sent -> withdrawal sent; payout completed -> withdrawal completed (ledger).
--    Order on failure: payout failed -> withdrawal rejected (money back to the customer).
--    The database refuses the other order, and refuses rejecting a withdrawal whose payout already went out.
--  * The customer's destination (bank account, wallet number, address) is stored sealed (AES-256-GCM) on the
--    withdrawal, with a short masked hint for screens.

ALTER TABLE withdrawals
  ADD COLUMN payout_channel     text CHECK (payout_channel IS NULL OR payout_channel IN ('bank', 'card', 'bkash', 'nagad', 'crypto')),
  ADD COLUMN destination_sealed text CHECK (destination_sealed IS NULL OR length(destination_sealed) BETWEEN 20 AND 1000),
  ADD COLUMN destination_hint   text CHECK (destination_hint IS NULL OR length(destination_hint) BETWEEN 1 AND 40),
  ADD CONSTRAINT withdrawals_destination CHECK ((destination_sealed IS NULL) = (destination_hint IS NULL)
                                                 AND (destination_sealed IS NOT NULL OR payout_channel IS NULL OR payout_channel = 'card'));

CREATE TABLE payouts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id    uuid NOT NULL UNIQUE REFERENCES withdrawals(id) ON DELETE RESTRICT,
  channel          text NOT NULL CHECK (channel IN ('bank', 'card', 'bkash', 'nagad', 'crypto')),
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  idempotency_key  text NOT NULL UNIQUE CHECK (idempotency_key ~ '^po:[0-9a-f-]{36}$'),
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'completed', 'failed', 'held', 'cancelled')),
  provider         text CHECK (provider IS NULL OR provider ~ '^[a-z][a-z0-9_-]{1,40}$'),
  provider_ref     text UNIQUE CHECK (provider_ref IS NULL OR provider_ref ~ '^[A-Za-z0-9._:-]{1,100}$'),
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 1000),
  next_try_at      timestamptz NOT NULL DEFAULT now(),
  last_error       text CHECK (last_error IS NULL OR length(last_error) <= 200),
  retried_by       uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  checked_at       timestamptz,
  done_at          timestamptz,
  CHECK ((status IN ('sent', 'completed')) <= (provider IS NOT NULL AND provider_ref IS NOT NULL AND sent_at IS NOT NULL)),
  CHECK ((status IN ('completed', 'failed', 'cancelled')) = (done_at IS NOT NULL))
);
CREATE INDEX payouts_due ON payouts (next_try_at) WHERE status = 'queued';
CREATE INDEX payouts_sent ON payouts (checked_at NULLS FIRST) WHERE status = 'sent';

CREATE FUNCTION payout_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.withdrawal_id, NEW.channel, NEW.amount_minor, NEW.currency, NEW.idempotency_key, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.withdrawal_id, OLD.channel, OLD.amount_minor, OLD.currency, OLD.idempotency_key, OLD.created_at)
     OR (OLD.provider IS NOT NULL AND NEW.provider IS DISTINCT FROM OLD.provider)
     OR (OLD.provider_ref IS NOT NULL AND NEW.provider_ref IS DISTINCT FROM OLD.provider_ref) THEN
    RAISE EXCEPTION 'a payout''s terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('completed', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'a finished payout cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status, NEW.status) IN (('queued', 'sent'), ('queued', 'held'), ('queued', 'failed'), ('queued', 'cancelled'),
                                    ('held', 'cancelled'), ('sent', 'completed'), ('sent', 'failed'))
       OR (OLD.status = 'held' AND NEW.status = 'queued' AND NEW.retried_by IS NOT NULL)) THEN
    RAISE EXCEPTION 'payout status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payouts_check BEFORE UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION payout_check();
CREATE TRIGGER payouts_no_delete BEFORE DELETE ON payouts FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER payouts_no_truncate BEFORE TRUNCATE ON payouts FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Payouts are only made by the database, from an approved withdrawal, with its exact amount.
CREATE FUNCTION payout_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM withdrawals w WHERE w.id = NEW.withdrawal_id AND w.status = 'approved' AND w.payout_channel = NEW.channel
                   AND w.amount_minor = NEW.amount_minor AND w.currency = NEW.currency)
     OR NEW.status <> 'queued' OR NEW.provider IS NOT NULL OR NEW.provider_ref IS NOT NULL OR NEW.attempts <> 0
     OR NEW.idempotency_key <> 'po:' || NEW.withdrawal_id THEN
    RAISE EXCEPTION 'a payout copies an approved withdrawal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payouts_insert BEFORE INSERT ON payouts FOR EACH ROW EXECUTE FUNCTION payout_insert_check();

-- Approved withdrawal with a payout channel -> its payout, in the same transaction.
CREATE FUNCTION withdrawal_payout_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND NEW.payout_channel IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.status <> 'approved') THEN
    INSERT INTO payouts (withdrawal_id, channel, amount_minor, currency, idempotency_key)
    VALUES (NEW.id, NEW.payout_channel, NEW.amount_minor, NEW.currency, 'po:' || NEW.id) ON CONFLICT (withdrawal_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_payout_add AFTER INSERT OR UPDATE OF status ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_payout_add();

-- The withdrawal follows its payout, never the other way round; the destination never changes.
CREATE FUNCTION withdrawal_payout_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  IF (NEW.payout_channel, NEW.destination_sealed, NEW.destination_hint) IS DISTINCT FROM (OLD.payout_channel, OLD.destination_sealed, OLD.destination_hint) THEN
    RAISE EXCEPTION 'a withdrawal''s payout details are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = OLD.status OR OLD.payout_channel IS NULL THEN RETURN NEW; END IF;
  SELECT status, provider_ref INTO p FROM payouts WHERE withdrawal_id = OLD.id;
  IF NEW.status = 'sent' AND (p.status IS DISTINCT FROM 'sent' OR NEW.provider_ref IS DISTINCT FROM p.provider_ref) THEN
    RAISE EXCEPTION 'the withdrawal is sent only after its payout' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'completed' AND p.status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'the withdrawal is completed only after its payout' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('rejected', 'cancelled') THEN
    IF p.status IN ('sent', 'completed') THEN
      RAISE EXCEPTION 'this payout already went out; wait for the provider''s answer' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE payouts SET status = 'cancelled', done_at = now() WHERE withdrawal_id = OLD.id AND status IN ('queued', 'held');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_payout_guard BEFORE UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_payout_guard();

-- What happened to each payout, for staff and auditors (no destinations, no secrets).
CREATE TABLE payout_events (
  id          bigserial PRIMARY KEY,
  payout_id   uuid NOT NULL REFERENCES payouts(id) ON DELETE RESTRICT,
  kind        text NOT NULL CHECK (kind IN ('sent', 'retry', 'held', 'completed', 'failed', 'cancelled', 'retried', 'webhook')),
  detail      text NOT NULL DEFAULT '' CHECK (length(detail) <= 200),
  staff_id    uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payout_events_payout ON payout_events (payout_id, id);
CREATE TRIGGER payout_events_no_update BEFORE UPDATE ON payout_events FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER payout_events_no_delete BEFORE DELETE ON payout_events FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER payout_events_no_truncate BEFORE TRUNCATE ON payout_events FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

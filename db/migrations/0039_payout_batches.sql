-- 0039: offline payouts in batches (platform brief, Step 15, 2026-12-09).
-- Staff can pay held payouts by hand (bank, bKash, Nagad or crypto; never card): they put them in a batch, download
-- the batch file, pay each one at the bank or wallet, then mark each payout paid (bank reference + proof file) or
-- failed (the money goes back to the customer). The database keeps it honest:
--  * only payouts that no provider ever tried may go offline (a payout a provider may have paid is never paid twice);
--  * a batch's count and total must match its payouts; a payout joins one batch once;
--  * an offline payout is completed only with a reference, a proof file and the staff member who marked it;
--  * a batch closes by itself when none of its payouts is still open; nothing is ever deleted.

-- A provider was asked to send this payout at least once (attempts went up). Never goes back to false.
ALTER TABLE payouts ADD COLUMN provider_tried boolean NOT NULL DEFAULT false;
UPDATE payouts SET provider_tried = true WHERE attempts > 0 AND status IN ('queued', 'sent', 'held');

CREATE TABLE payout_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel       text NOT NULL CHECK (channel IN ('bank', 'bkash', 'nagad', 'crypto')),
  currency      char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  payout_count  integer NOT NULL CHECK (payout_count BETWEEN 1 AND 500),
  total_minor   bigint NOT NULL CHECK (total_minor > 0),
  created_by    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  exported_at   timestamptz,
  exported_by   uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  export_count  integer NOT NULL DEFAULT 0 CHECK (export_count BETWEEN 0 AND 10000),
  closed_at     timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((export_count > 0) = (exported_at IS NOT NULL AND exported_by IS NOT NULL))
);
CREATE INDEX payout_batches_recent ON payout_batches (created_at DESC);

ALTER TABLE payouts
  ADD COLUMN batch_id          uuid REFERENCES payout_batches(id) ON DELETE RESTRICT,
  ADD COLUMN paid_reference    text CHECK (paid_reference IS NULL OR paid_reference ~ '^[A-Za-z0-9 ._:/#-]{3,80}$'),
  ADD COLUMN proof_storage_key text CHECK (proof_storage_key IS NULL OR proof_storage_key ~ '^[a-f0-9]{64}$'),
  ADD COLUMN proof_key_sealed  text CHECK (proof_key_sealed IS NULL OR length(proof_key_sealed) BETWEEN 20 AND 400),
  ADD COLUMN proof_sha256      char(64) CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[a-f0-9]{64}$'),
  ADD COLUMN proof_mime        text CHECK (proof_mime IS NULL OR proof_mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  ADD COLUMN done_by           uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  -- Offline means: in a batch, provider 'offline', reference 'offline:<payout id>'.
  ADD CONSTRAINT payouts_offline_shape CHECK ((batch_id IS NOT NULL) = (provider IS NOT DISTINCT FROM 'offline')
                                              AND (batch_id IS NULL OR provider_ref = 'offline:' || id::text)),
  -- An offline payout is paid only with a reference, a proof file and who marked it; failed only with who and why.
  ADD CONSTRAINT payouts_offline_done CHECK (batch_id IS NULL OR status NOT IN ('completed', 'failed') OR done_by IS NOT NULL),
  ADD CONSTRAINT payouts_offline_paid CHECK (batch_id IS NULL OR status <> 'completed'
                                             OR (paid_reference IS NOT NULL AND proof_storage_key IS NOT NULL AND proof_key_sealed IS NOT NULL
                                                 AND proof_sha256 IS NOT NULL AND proof_mime IS NOT NULL)),
  ADD CONSTRAINT payouts_offline_failed CHECK (batch_id IS NULL OR status <> 'failed' OR last_error IS NOT NULL),
  ADD CONSTRAINT payouts_paid_fields CHECK ((paid_reference IS NULL AND proof_storage_key IS NULL AND done_by IS NULL) OR batch_id IS NOT NULL);
CREATE INDEX payouts_batch ON payouts (batch_id) WHERE batch_id IS NOT NULL;

-- New fields start empty; offline only through a batch, from 'held', never tried by a provider, never for cards.
CREATE FUNCTION payout_offline_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.batch_id IS NOT NULL OR NEW.provider_tried OR NEW.paid_reference IS NOT NULL OR NEW.proof_storage_key IS NOT NULL OR NEW.done_by IS NOT NULL THEN
      RAISE EXCEPTION 'a payout starts without offline details' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.attempts > OLD.attempts THEN NEW.provider_tried := true; END IF;
  IF OLD.provider_tried AND NOT NEW.provider_tried THEN
    RAISE EXCEPTION 'a provider already tried this payout' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.batch_id IS NOT NULL AND NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
    RAISE EXCEPTION 'a payout stays in its batch' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.batch_id IS NULL AND NEW.batch_id IS NOT NULL THEN
    IF OLD.status <> 'held' OR NEW.status <> 'sent' OR OLD.provider_tried OR NEW.provider_tried OR OLD.attempts <> 0 OR OLD.channel = 'card'
       OR NOT EXISTS (SELECT 1 FROM payout_batches b WHERE b.id = NEW.batch_id AND b.status = 'open' AND b.channel = OLD.channel AND b.currency = OLD.currency) THEN
      RAISE EXCEPTION 'only a held payout no provider tried may be paid offline' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- Offline payouts are finished only by staff (done_by), and the paid details are written once, when finishing.
  IF NEW.batch_id IS NOT NULL AND NEW.status <> OLD.status AND NEW.done_by IS NULL THEN
    RAISE EXCEPTION 'staff finish an offline payout' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.paid_reference, OLD.proof_storage_key, OLD.proof_key_sealed, OLD.proof_sha256, OLD.proof_mime, OLD.done_by)
     IS DISTINCT FROM (NEW.paid_reference, NEW.proof_storage_key, NEW.proof_key_sealed, NEW.proof_sha256, NEW.proof_mime, NEW.done_by)
     AND NOT (OLD.status = 'sent' AND NEW.status IN ('completed', 'failed') AND OLD.batch_id IS NOT NULL) THEN
    RAISE EXCEPTION 'paid details are written once, when the payout is finished' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
-- Named to run before payouts_check (name order), so held -> sent through a batch is allowed there.
CREATE TRIGGER payouts_a_offline BEFORE INSERT OR UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION payout_offline_check();

-- The 0035 state machine, plus held -> sent for a payout joining an offline batch.
CREATE OR REPLACE FUNCTION payout_check() RETURNS trigger LANGUAGE plpgsql AS $$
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
       OR (OLD.status = 'held' AND NEW.status = 'queued' AND NEW.retried_by IS NOT NULL)
       OR (OLD.status = 'held' AND NEW.status = 'sent' AND OLD.batch_id IS NULL AND NEW.batch_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'payout status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  -- A payout in an offline batch is never sent by a provider again.
  IF NEW.batch_id IS NOT NULL AND NEW.status = 'queued' THEN
    RAISE EXCEPTION 'an offline payout is not sent again' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- A batch's numbers match its payouts (checked at commit, after they were moved in); only export and close change.
CREATE FUNCTION payout_batch_totals() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer; s bigint;
BEGIN
  SELECT count(*), coalesce(sum(amount_minor), 0) INTO n, s FROM payouts WHERE batch_id = NEW.id;
  IF n <> NEW.payout_count OR s <> NEW.total_minor THEN
    RAISE EXCEPTION 'a batch''s count and total must match its payouts' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER payout_batches_totals AFTER INSERT ON payout_batches DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION payout_batch_totals();

CREATE FUNCTION payout_batch_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.channel, NEW.currency, NEW.payout_count, NEW.total_minor, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.channel, OLD.currency, OLD.payout_count, OLD.total_minor, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a batch''s contents are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'closed' AND (NEW.status <> 'closed' OR NEW.closed_at IS DISTINCT FROM OLD.closed_at) THEN
    RAISE EXCEPTION 'a closed batch stays closed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'closed' AND OLD.status = 'open' AND EXISTS (SELECT 1 FROM payouts p WHERE p.batch_id = NEW.id AND p.status = 'sent') THEN
    RAISE EXCEPTION 'a batch closes when all its payouts are finished' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.export_count < OLD.export_count THEN
    RAISE EXCEPTION 'exports are counted, never undone' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payout_batches_check BEFORE UPDATE ON payout_batches FOR EACH ROW EXECUTE FUNCTION payout_batch_check();
CREATE TRIGGER payout_batches_no_delete BEFORE DELETE ON payout_batches FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER payout_batches_no_truncate BEFORE TRUNCATE ON payout_batches FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- The batch closes when its last open payout is finished.
CREATE FUNCTION payout_batch_close() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.batch_id IS NOT NULL AND NEW.status IN ('completed', 'failed') AND OLD.status = 'sent'
     AND NOT EXISTS (SELECT 1 FROM payouts p WHERE p.batch_id = NEW.batch_id AND p.status = 'sent') THEN
    UPDATE payout_batches SET status = 'closed', closed_at = now() WHERE id = NEW.batch_id AND status = 'open';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER payouts_batch_close AFTER UPDATE OF status ON payouts FOR EACH ROW EXECUTE FUNCTION payout_batch_close();

ALTER TABLE payout_events DROP CONSTRAINT payout_events_kind_check;
ALTER TABLE payout_events ADD CONSTRAINT payout_events_kind_check
  CHECK (kind IN ('sent', 'retry', 'held', 'completed', 'failed', 'cancelled', 'retried', 'webhook', 'batched', 'exported', 'proof_viewed'));

-- Makes one batch from the oldest held payouts of one channel and currency that no provider tried (at most p_max),
-- moves them to 'sent' (provider 'offline') and their withdrawals with them. Returns the batch id, or NULL if none.
CREATE FUNCTION payout_batch_make(p_channel text, p_currency text, p_staff uuid, p_max integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; n integer; s bigint; b uuid;
BEGIN
  IF p_max NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'a batch holds 1 to 500 payouts' USING ERRCODE = 'check_violation'; END IF;
  SELECT array_agg(id ORDER BY created_at), count(*), coalesce(sum(amount_minor), 0) INTO ids, n, s FROM (
    SELECT id, created_at, amount_minor FROM payouts
    WHERE status = 'held' AND NOT provider_tried AND attempts = 0 AND batch_id IS NULL AND channel = p_channel AND currency = p_currency
    ORDER BY created_at LIMIT p_max FOR UPDATE SKIP LOCKED) x;
  IF n = 0 THEN RETURN NULL; END IF;
  INSERT INTO payout_batches (channel, currency, payout_count, total_minor, created_by) VALUES (p_channel, p_currency, n, s, p_staff) RETURNING id INTO b;
  UPDATE payouts SET status = 'sent', provider = 'offline', provider_ref = 'offline:' || id::text, sent_at = now(), batch_id = b, last_error = NULL
  WHERE id = ANY (ids);
  UPDATE withdrawals w SET status = 'sent', provider_ref = p.provider_ref FROM payouts p
  WHERE p.batch_id = b AND w.id = p.withdrawal_id AND w.status = 'approved';
  INSERT INTO payout_events (payout_id, kind, detail, staff_id) SELECT id, 'batched', b::text, p_staff FROM payouts WHERE batch_id = b;
  RETURN b;
END $$;

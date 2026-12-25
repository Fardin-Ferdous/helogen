-- Undo 0039. Refuses once a batch was made (those payouts were paid or are being paid by hand).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM payout_batches) THEN RAISE EXCEPTION 'payout batches exist, so 0039 cannot be rolled back'; END IF;
  IF EXISTS (SELECT 1 FROM payout_events WHERE kind IN ('batched', 'exported', 'proof_viewed')) THEN RAISE EXCEPTION 'offline payout events exist, so 0039 cannot be rolled back'; END IF;
END $$;
DROP FUNCTION payout_batch_make(text, text, uuid, integer);
ALTER TABLE payout_events DROP CONSTRAINT payout_events_kind_check;
ALTER TABLE payout_events ADD CONSTRAINT payout_events_kind_check
  CHECK (kind IN ('sent', 'retry', 'held', 'completed', 'failed', 'cancelled', 'retried', 'webhook'));
DROP TRIGGER payouts_batch_close ON payouts;
DROP FUNCTION payout_batch_close();
DROP TRIGGER payout_batches_no_truncate ON payout_batches;
DROP TRIGGER payout_batches_no_delete ON payout_batches;
DROP TRIGGER payout_batches_check ON payout_batches;
DROP FUNCTION payout_batch_check();
DROP TRIGGER payout_batches_totals ON payout_batches;
DROP FUNCTION payout_batch_totals();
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
       OR (OLD.status = 'held' AND NEW.status = 'queued' AND NEW.retried_by IS NOT NULL)) THEN
    RAISE EXCEPTION 'payout status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER payouts_a_offline ON payouts;
DROP FUNCTION payout_offline_check();
DROP INDEX payouts_batch;
ALTER TABLE payouts DROP CONSTRAINT payouts_paid_fields, DROP CONSTRAINT payouts_offline_failed, DROP CONSTRAINT payouts_offline_paid,
  DROP CONSTRAINT payouts_offline_done, DROP CONSTRAINT payouts_offline_shape,
  DROP COLUMN done_by, DROP COLUMN proof_mime, DROP COLUMN proof_sha256, DROP COLUMN proof_key_sealed, DROP COLUMN proof_storage_key,
  DROP COLUMN paid_reference, DROP COLUMN batch_id;
DROP TABLE payout_batches;
ALTER TABLE payouts DROP COLUMN provider_tried;

-- Undo 0035. Refuses once a payout exists: it is part of a withdrawal's record.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM payouts) OR EXISTS (SELECT 1 FROM withdrawals WHERE payout_channel IS NOT NULL) THEN
    RAISE EXCEPTION 'payouts were used, so 0035 cannot be rolled back';
  END IF;
END $$;
DROP TABLE payout_events;
DROP TRIGGER withdrawals_payout_guard ON withdrawals;
DROP FUNCTION withdrawal_payout_guard();
DROP TRIGGER withdrawals_payout_add ON withdrawals;
DROP FUNCTION withdrawal_payout_add();
DROP TABLE payouts;
DROP FUNCTION payout_insert_check();
DROP FUNCTION payout_check();
ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_destination, DROP COLUMN destination_hint, DROP COLUMN destination_sealed, DROP COLUMN payout_channel;

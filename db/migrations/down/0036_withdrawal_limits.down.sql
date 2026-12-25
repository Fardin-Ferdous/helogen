-- Undo 0036. Refuses once limits were changed by a request or a withdrawal was counted against them.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM withdrawal_limits WHERE request_id IS NOT NULL) OR EXISTS (SELECT 1 FROM client_withdrawal_limits)
     OR EXISTS (SELECT 1 FROM withdrawals WHERE usd_minor IS NOT NULL) THEN
    RAISE EXCEPTION 'withdrawal limits were used, so 0036 cannot be rolled back';
  END IF;
END $$;
DROP INDEX withdrawals_user_recent;
DROP TRIGGER withdrawals_limit ON withdrawals;
DROP FUNCTION withdrawal_limit_check();
ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_limit_fields, DROP COLUMN limit_rate_micro_usd, DROP COLUMN usd_minor, DROP COLUMN kyc_level;
DROP TABLE client_withdrawal_limits;
DROP TABLE withdrawal_limits;

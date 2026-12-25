-- Undo 0043. Refuses once an earnings withdrawal exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM withdrawals WHERE route LIKE 'earnings:%') THEN
    RAISE EXCEPTION 'partner earnings were withdrawn, so 0043 cannot be rolled back';
  END IF;
END $$;
DROP TRIGGER withdrawals_earnings ON withdrawals;
DROP FUNCTION withdrawal_earnings_check();
DROP FUNCTION partner_earnings_available(uuid);

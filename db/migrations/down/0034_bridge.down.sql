-- Undo 0034. Refuses once a MetaTrader login was linked or a job was sent: that record must stay.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM bridge_accounts WHERE login IS NOT NULL) OR EXISTS (SELECT 1 FROM bridge_sync WHERE status <> 'pending' OR attempts > 0) THEN
    RAISE EXCEPTION 'the MetaTrader bridge was used, so 0034 cannot be rolled back';
  END IF;
END $$;
DROP TRIGGER postings_bridge ON postings;
DROP FUNCTION bridge_posting_add();
DROP TABLE bridge_sync;
DROP FUNCTION bridge_sync_insert_check();
DROP FUNCTION bridge_sync_check();
DROP TRIGGER trading_accounts_platform_fixed ON trading_accounts;
DROP FUNCTION trading_account_platform_fixed();
DROP TRIGGER trading_accounts_bridge ON trading_accounts;
DROP FUNCTION bridge_account_add();
DROP TABLE bridge_accounts;
DROP FUNCTION bridge_account_check();

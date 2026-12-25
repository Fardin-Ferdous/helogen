-- Undo 0047. Refuses once an integration request exists: approvals and the audit trail are kept for good.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM approval_requests WHERE kind = 'integration_settings') THEN
    RAISE EXCEPTION 'integration requests exist, so 0047 cannot be rolled back';
  END IF;
END $$;
DROP TABLE integration_settings;
DROP FUNCTION integration_settings_check();
DROP TABLE integration_drafts;
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close'));

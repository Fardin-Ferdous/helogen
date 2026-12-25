-- Undo 0025. Refuses when two-person requests of the new kind (or bigger payloads) exist: those are part of the record.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM approval_requests WHERE kind = 'trading_settings' OR length(payload::text) > 2000) THEN
    RAISE EXCEPTION 'trading_settings requests exist; they are part of the record, so 0025 cannot be rolled back';
  END IF;
END $$;

ALTER TABLE trading_accounts DROP CONSTRAINT trading_accounts_type_fk;
DROP TABLE account_types;
DROP FUNCTION settings_history_add();
DROP FUNCTION settings_change_check();
DROP TABLE settings_history;

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_payload_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_payload_check CHECK (length(payload::text) <= 2000);
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings'));

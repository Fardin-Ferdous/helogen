-- Undo 0061. Refuses (the constraint fails) while customer_control requests exist: they are part of the audit trail
-- and are never deleted, so roll back only a database where none was made.
DROP INDEX IF EXISTS approval_requests_customer;
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close', 'integration_settings', 'readiness_verify'));

-- Undo 0032. Refuses once a desk close happened: those trades must keep who closed them and why.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM positions WHERE close_reason = 'admin') OR EXISTS (SELECT 1 FROM approval_requests WHERE kind = 'position_close') THEN
    RAISE EXCEPTION 'desk closes exist, so 0032 cannot be rolled back';
  END IF;
END $$;
DROP TRIGGER positions_admin_close ON positions;
DROP FUNCTION position_admin_close_check();
ALTER TABLE positions DROP CONSTRAINT positions_admin_close_check;
ALTER TABLE positions DROP COLUMN close_request_id;
ALTER TABLE positions DROP COLUMN closed_by;
ALTER TABLE positions DROP CONSTRAINT positions_close_reason_check;
ALTER TABLE positions ADD CONSTRAINT positions_close_reason_check
  CHECK (close_reason IS NULL OR close_reason IN ('client', 'stop_loss', 'take_profit', 'stop_out'));
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings'));

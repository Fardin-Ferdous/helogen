-- 0032: dealing desk (Step 8). Staff can close a customer's open trade at the market price, only through a two-person
-- request ('position_close'). The database checks it: an 'admin' close names the executed request that asked for
-- exactly this trade, and the staff member who asked.
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close'));

ALTER TABLE positions DROP CONSTRAINT positions_close_reason_check;
ALTER TABLE positions ADD CONSTRAINT positions_close_reason_check
  CHECK (close_reason IS NULL OR close_reason IN ('client', 'stop_loss', 'take_profit', 'stop_out', 'admin'));
ALTER TABLE positions ADD COLUMN closed_by uuid REFERENCES staff_users(id) ON DELETE RESTRICT;
ALTER TABLE positions ADD COLUMN close_request_id uuid UNIQUE REFERENCES approval_requests(id) ON DELETE RESTRICT;
ALTER TABLE positions ADD CONSTRAINT positions_admin_close_check
  CHECK ((close_reason IS NOT DISTINCT FROM 'admin') = (closed_by IS NOT NULL AND close_request_id IS NOT NULL));

CREATE FUNCTION position_admin_close_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.close_reason IS NOT DISTINCT FROM 'admin' AND OLD.status = 'open' THEN
    IF NOT EXISTS (SELECT 1 FROM approval_requests r
                   WHERE r.id = NEW.close_request_id AND r.kind = 'position_close' AND r.status = 'executed'
                     AND r.payload ->> 'positionId' = NEW.id::text AND r.requested_by = NEW.closed_by) THEN
      RAISE EXCEPTION 'a desk close needs an approved request for this trade' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER positions_admin_close BEFORE UPDATE ON positions FOR EACH ROW EXECUTE FUNCTION position_admin_close_check();

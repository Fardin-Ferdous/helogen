-- 0061: Customer controls from the staff panel (owner, 2026-12-15): lock or unlock sign-in, sign out everywhere,
-- remove 2-step sign-in, change a trading account's leverage, archive or reinstate it, close a copy-trading strategy.
-- One new approval kind. Like every other kind it runs only after an active admin approves (0053 triggers); an admin's
-- own request is approved as they ask. Who may ask for which action is checked by the staff service.

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close', 'integration_settings', 'readiness_verify', 'customer_control'));

-- The customer page lists the requests about one customer (pending first). Small, partial: only this kind.
CREATE INDEX approval_requests_customer ON approval_requests ((payload->>'customerId'), created_at DESC) WHERE kind = 'customer_control';

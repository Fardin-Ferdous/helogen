-- 0047: API integrations (owner, 2026-12-12). Admins paste outside-service keys (SMS, email, prices, Google, ...) on the
-- Admin portal; every change is a two-person request ('integration_settings', admin asks, a different admin approves).
--  * integration_drafts: the values an admin typed, already encrypted (field key ring), waiting for the approval. The
--    approval request itself holds only the draft id and a masked summary, so no key is ever in a request or the audit log.
--  * integration_settings: the active values per service (encrypted), and whether the service is switched off.
-- The database refuses any change that is not backed by an executed request for exactly this service and these values.

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close', 'integration_settings'));

CREATE TABLE integration_drafts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot        text NOT NULL CHECK (slot ~ '^[a-z][a-z0-9_]{1,40}$'),
  sealed      jsonb NOT NULL CHECK (jsonb_typeof(sealed) = 'object' AND length(sealed::text) <= 8000),
  created_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER integration_drafts_fixed BEFORE UPDATE ON integration_drafts FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE TABLE integration_settings (
  slot        text PRIMARY KEY CHECK (slot ~ '^[a-z][a-z0-9_]{1,40}$'),
  sealed      jsonb NOT NULL CHECK (jsonb_typeof(sealed) = 'object' AND length(sealed::text) <= 8000),
  enabled     boolean NOT NULL DEFAULT true,
  request_id  uuid NOT NULL REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION integration_settings_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r approval_requests%ROWTYPE;
DECLARE act text;
DECLARE draft jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.slot <> OLD.slot THEN RAISE EXCEPTION 'integration slot cannot change'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.request_id = OLD.request_id THEN RAISE EXCEPTION 'integration changes need a new two-person request'; END IF;
  SELECT * INTO r FROM approval_requests WHERE id = NEW.request_id;
  IF NOT FOUND OR r.kind <> 'integration_settings' OR r.status <> 'executed' OR r.result IS NOT NULL OR r.payload ->> 'slot' IS DISTINCT FROM NEW.slot THEN
    RAISE EXCEPTION 'integration changes need an executed two-person request';
  END IF;
  act := r.payload ->> 'action';
  IF act = 'save' THEN
    SELECT d.sealed INTO draft FROM integration_drafts d WHERE d.id::text = r.payload ->> 'draftId' AND d.slot = NEW.slot;
    IF draft IS NULL OR NEW.sealed IS DISTINCT FROM draft
       OR (TG_OP = 'INSERT' AND NOT NEW.enabled) OR (TG_OP = 'UPDATE' AND NEW.enabled <> OLD.enabled) THEN
      RAISE EXCEPTION 'integration values must match the approved request';
    END IF;
  ELSIF act IN ('enable', 'disable') THEN
    IF NEW.enabled <> (act = 'enable') OR (TG_OP = 'UPDATE' AND NEW.sealed IS DISTINCT FROM OLD.sealed) OR (TG_OP = 'INSERT' AND NEW.sealed <> '{}'::jsonb) THEN
      RAISE EXCEPTION 'an on/off request may only switch the service on or off';
    END IF;
  ELSIF act = 'clear' THEN
    IF NEW.sealed <> '{}'::jsonb OR (TG_OP = 'INSERT' AND NOT NEW.enabled) OR (TG_OP = 'UPDATE' AND NEW.enabled <> OLD.enabled) THEN
      RAISE EXCEPTION 'a clear request may only remove the saved values';
    END IF;
  ELSE
    RAISE EXCEPTION 'integration changes need an executed two-person request';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER integration_settings_check BEFORE INSERT OR UPDATE ON integration_settings FOR EACH ROW EXECUTE FUNCTION integration_settings_check();
CREATE TRIGGER integration_settings_no_delete BEFORE DELETE ON integration_settings FOR EACH ROW EXECUTE FUNCTION staff_append_only();

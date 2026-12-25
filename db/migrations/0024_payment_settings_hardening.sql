-- 0024: tighter database checks for the payment settings from 0023 (found in the security review, 2026-12-08).
--  * A request can be used only while it is being carried out (executed, outcome not yet written). An old request can
--    no longer be replayed later by a bug or a direct SQL call to put back an old address or bank account.
--  * Providers: adding needs an "add" request, editing an "edit" request, and EVERY field must equal the approved one
--    (not only name and details). An on/off request may change only the on/off state, in the direction approved.
--  * The request that wrote a row cannot be used again for the same row.

CREATE OR REPLACE FUNCTION payment_settings_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.request_id = OLD.request_id THEN
    RAISE EXCEPTION 'payment setting changes need a new two-person request';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM approval_requests r WHERE r.id = NEW.request_id AND r.kind = 'payment_settings' AND r.status = 'executed' AND r.result IS NULL
         AND r.payload ->> 'action' = 'set_address' AND r.payload ->> 'address' = NEW.value) THEN
    RAISE EXCEPTION 'payment setting changes need an executed two-person request';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION payment_providers_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r approval_requests%ROWTYPE;
DECLARE act text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.code <> OLD.code OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at) THEN
    RAISE EXCEPTION 'provider code cannot change';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.request_id = OLD.request_id THEN
    RAISE EXCEPTION 'payment provider changes need a new two-person request';
  END IF;
  SELECT * INTO r FROM approval_requests WHERE id = NEW.request_id;
  IF NOT FOUND OR r.kind <> 'payment_settings' OR r.status <> 'executed' OR r.result IS NOT NULL OR r.payload ->> 'code' IS DISTINCT FROM NEW.code THEN
    RAISE EXCEPTION 'payment provider changes need an executed two-person request';
  END IF;
  act := r.payload ->> 'action';
  IF act IN ('add_provider', 'edit_provider') THEN
    IF (TG_OP = 'INSERT') <> (act = 'add_provider') THEN
      RAISE EXCEPTION 'payment provider changes need an executed two-person request';
    END IF;
    IF NEW.kind IS DISTINCT FROM r.payload ->> 'kind' OR NEW.name IS DISTINCT FROM r.payload ->> 'name'
       OR NEW.details IS DISTINCT FROM r.payload -> 'details' OR to_jsonb(NEW.currencies) IS DISTINCT FROM r.payload -> 'currencies'
       OR NEW.min_minor::text IS DISTINCT FROM r.payload ->> 'minMinor' OR NEW.max_minor::text IS DISTINCT FROM r.payload ->> 'maxMinor'
       OR NEW.processing_time IS DISTINCT FROM r.payload ->> 'processingTime'
       OR (TG_OP = 'INSERT' AND NOT NEW.enabled) OR (TG_OP = 'UPDATE' AND NEW.enabled <> OLD.enabled) THEN
      RAISE EXCEPTION 'payment provider must match the approved request';
    END IF;
  ELSIF act IN ('enable_provider', 'disable_provider') AND TG_OP = 'UPDATE' THEN
    IF NEW.enabled <> (act = 'enable_provider') OR NEW.kind <> OLD.kind OR NEW.name <> OLD.name OR NEW.details <> OLD.details
       OR NEW.currencies <> OLD.currencies OR NEW.min_minor <> OLD.min_minor OR NEW.max_minor <> OLD.max_minor OR NEW.processing_time <> OLD.processing_time THEN
      RAISE EXCEPTION 'an on/off request may only switch the provider on or off';
    END IF;
  ELSE
    RAISE EXCEPTION 'payment provider changes need an executed two-person request';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

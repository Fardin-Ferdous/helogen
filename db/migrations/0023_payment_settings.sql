-- 0023: payment settings set in the Admin CMS (owner, 2026-12-08), each change only through a two-person request.
--  * payment_settings: the company's public deposit wallet address (MetaMask deposits). Replaces CRYPTO_DEPOSIT_ADDRESS.
--  * payment_providers: manual bank / e-wallet transfer methods (the customer pays the company account, staff check the
--    money arrived and approve). Card and other API providers need their own integration and keys in the vault.
--  * manual_payments + manual_payment_reviews: one checkout per manual deposit and the staff votes on it.
-- The database refuses any change that is not backed by an executed approval request with the same values, so a bug or
-- a direct SQL call cannot swap the deposit address or a bank account number.

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings'));

CREATE TABLE payment_settings (
  key         text PRIMARY KEY CHECK (key IN ('deposit_address')),
  value       text NOT NULL CHECK (value ~ '^0x[0-9a-f]{40}$' AND value <> '0x0000000000000000000000000000000000000000'),
  request_id  uuid NOT NULL REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION payment_settings_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM approval_requests r WHERE r.id = NEW.request_id AND r.kind = 'payment_settings' AND r.status = 'executed'
         AND r.payload ->> 'action' = 'set_address' AND r.payload ->> 'address' = NEW.value) THEN
    RAISE EXCEPTION 'payment setting changes need an executed two-person request';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER payment_settings_check BEFORE INSERT OR UPDATE ON payment_settings FOR EACH ROW EXECUTE FUNCTION payment_settings_check();
CREATE TRIGGER payment_settings_no_delete BEFORE DELETE ON payment_settings FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE TABLE payment_providers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE CHECK (code ~ '^mn_[a-z0-9]{8,20}$'),
  kind             text NOT NULL CHECK (kind IN ('bank', 'ewallet')),
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  details          jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 2000),
  currencies       text[] NOT NULL CHECK (cardinality(currencies) BETWEEN 1 AND 5),
  min_minor        bigint NOT NULL CHECK (min_minor > 0),
  max_minor        bigint NOT NULL,
  processing_time  text NOT NULL CHECK (length(processing_time) BETWEEN 2 AND 60),
  enabled          boolean NOT NULL DEFAULT true,
  request_id       uuid NOT NULL REFERENCES approval_requests(id) ON DELETE RESTRICT,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (max_minor >= min_minor AND max_minor <= 100000000)
);

CREATE FUNCTION payment_providers_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM approval_requests r WHERE r.id = NEW.request_id AND r.kind = 'payment_settings' AND r.status = 'executed'
         AND r.payload ->> 'code' = NEW.code
         AND (r.payload ->> 'action' IN ('enable_provider', 'disable_provider')
              OR (r.payload ->> 'action' IN ('add_provider', 'edit_provider') AND r.payload -> 'details' = NEW.details AND r.payload ->> 'name' = NEW.name))) THEN
    RAISE EXCEPTION 'payment provider changes need an executed two-person request';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.code <> OLD.code OR NEW.id <> OLD.id) THEN RAISE EXCEPTION 'provider code cannot change'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER payment_providers_check BEFORE INSERT OR UPDATE ON payment_providers FOR EACH ROW EXECUTE FUNCTION payment_providers_check();
CREATE TRIGGER payment_providers_no_delete BEFORE DELETE ON payment_providers FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- One manual checkout per deposit. The company account details are copied in at checkout, so a later edit of the
-- provider never changes what a customer was told to pay into.
CREATE TABLE manual_payments (
  ref               text PRIMARY KEY CHECK (ref ~ '^mn_[0-9a-f]{24}$'),
  deposit_id        uuid NOT NULL UNIQUE REFERENCES deposits(id) ON DELETE RESTRICT,
  provider_code     text NOT NULL REFERENCES payment_providers(code) ON DELETE RESTRICT,
  pay_code          text NOT NULL UNIQUE CHECK (pay_code ~ '^[A-Z0-9]{8}$'),
  details           jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 2200),
  approvals_needed  smallint NOT NULL CHECK (approvals_needed IN (1, 2)),
  payer_reference   text CHECK (payer_reference IS NULL OR length(payer_reference) BETWEEN 3 AND 80),
  status            text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'submitted', 'succeeded', 'failed', 'cancelled')),
  failure_reason    text CHECK (failure_reason IS NULL OR length(failure_reason) <= 200),
  submitted_at      timestamptz,
  decided_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'waiting') = (submitted_at IS NULL) OR status IN ('cancelled', 'failed'))
);
CREATE INDEX manual_payments_open ON manual_payments (status, submitted_at) WHERE status IN ('waiting', 'submitted');

CREATE TABLE manual_payment_reviews (
  ref         text NOT NULL REFERENCES manual_payments(ref) ON DELETE RESTRICT,
  staff_id    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  vote        text NOT NULL CHECK (vote IN ('approve', 'reject')),
  note        text CHECK (note IS NULL OR length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ref, staff_id)
);
CREATE TRIGGER manual_payment_reviews_append_only BEFORE UPDATE OR DELETE ON manual_payment_reviews FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Allowed status changes; "succeeded" only with enough approvals from DIFFERENT staff, given after the customer said paid.
CREATE FUNCTION manual_payments_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.ref <> OLD.ref OR NEW.deposit_id <> OLD.deposit_id OR NEW.pay_code <> OLD.pay_code OR NEW.details <> OLD.details
       OR NEW.approvals_needed <> OLD.approvals_needed OR NEW.provider_code <> OLD.provider_code THEN
      RAISE EXCEPTION 'manual payment details are fixed';
    END IF;
    IF OLD.status <> NEW.status AND NOT (
         (OLD.status = 'waiting' AND NEW.status IN ('submitted', 'cancelled', 'failed'))
      OR (OLD.status = 'submitted' AND NEW.status IN ('succeeded', 'failed'))) THEN
      RAISE EXCEPTION 'manual payment: % -> % is not allowed', OLD.status, NEW.status;
    END IF;
    IF OLD.status IN ('succeeded', 'failed', 'cancelled') THEN RAISE EXCEPTION 'manual payment is closed'; END IF;
    IF NEW.status = 'succeeded' AND (SELECT count(*) FROM manual_payment_reviews v WHERE v.ref = NEW.ref AND v.vote = 'approve' AND v.created_at >= OLD.submitted_at) < NEW.approvals_needed THEN
      RAISE EXCEPTION 'manual payment needs % approval(s)', NEW.approvals_needed;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER manual_payments_check BEFORE UPDATE ON manual_payments FOR EACH ROW EXECUTE FUNCTION manual_payments_check();
CREATE TRIGGER manual_payments_no_delete BEFORE DELETE ON manual_payments FOR EACH ROW EXECUTE FUNCTION staff_append_only();

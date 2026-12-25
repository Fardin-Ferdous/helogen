-- Phase 6: back office. Staff are separate from customers; passkeys only; two-person approvals;
-- emergency switches shared by both apps; tamper-evident (hash-chained) audit log.

CREATE TABLE staff_users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email LIKE '%_@_%'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  roles       text[] NOT NULL CHECK (cardinality(roles) BETWEEN 1 AND 4 AND roles <@ ARRAY['support', 'compliance', 'finance', 'admin']::text[]),
  status      text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_passkeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id       uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  credential_id  text NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]{16,255}$'),
  public_key     text NOT NULL CHECK (length(public_key) BETWEEN 40 AND 2000),
  sign_count     bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  aaguid         text CHECK (aaguid IS NULL OR aaguid ~ '^[0-9a-f-]{36}$'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);

-- One-time links: passkey enrolment (sent by an admin) and development sign-in (never in production).
CREATE TABLE staff_tokens (
  token_hash  char(64) PRIMARY KEY,
  staff_id    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  purpose     text NOT NULL CHECK (purpose IN ('enroll', 'dev_login')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE staff_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose     text NOT NULL CHECK (purpose IN ('login', 'enroll')),
  staff_id    uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  challenge   text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43,86}$'),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE staff_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id         uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  token_hash       char(64) NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  idle_expires_at  timestamptz NOT NULL,
  expires_at       timestamptz NOT NULL,
  ip               inet,
  user_agent       text CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  revoked_at       timestamptz
);
CREATE INDEX staff_sessions_staff ON staff_sessions (staff_id) WHERE revoked_at IS NULL;

-- Anything sensitive that a single person must not do alone.
CREATE TABLE approval_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change')),
  payload       jsonb NOT NULL CHECK (length(payload::text) <= 2000),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  requested_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed', 'rejected', 'expired')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  decided_at    timestamptz,
  result        jsonb CHECK (result IS NULL OR length(result::text) <= 2000),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE INDEX approval_requests_pending ON approval_requests (created_at) WHERE status = 'pending';

CREATE TABLE approval_votes (
  request_id  uuid NOT NULL REFERENCES approval_requests(id) ON DELETE RESTRICT,
  staff_id    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  vote        text NOT NULL CHECK (vote IN ('approve', 'reject')),
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, staff_id)
);

-- The database itself refuses: voting on your own request, voting on a closed request,
-- executing without an approval from someone else, changing what was asked after the fact.
CREATE FUNCTION approval_vote_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r approval_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM approval_requests WHERE id = NEW.request_id FOR UPDATE;
  IF r.requested_by = NEW.staff_id THEN RAISE EXCEPTION 'requester cannot vote on their own request' USING ERRCODE = 'check_violation'; END IF;
  IF r.status <> 'pending' OR r.expires_at < now() THEN RAISE EXCEPTION 'request is not open' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approval_votes_check BEFORE INSERT ON approval_votes FOR EACH ROW EXECUTE FUNCTION approval_vote_check();

CREATE FUNCTION approval_request_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind OR NEW.payload <> OLD.payload OR NEW.reason <> OLD.reason OR NEW.requested_by <> OLD.requested_by
     OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'approval request fixed fields cannot change' USING ERRCODE = 'check_violation';
  END IF;
  -- After execution, only the outcome may be written, once (the effect runs right after the two-person check).
  IF OLD.status = 'executed' AND OLD.result IS NULL AND NEW.result IS NOT NULL AND NEW.status = 'executed'
     AND NEW.decided_at = OLD.decided_at THEN RETURN NEW; END IF;
  IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'approval request is closed' USING ERRCODE = 'check_violation'; END IF;
  IF NEW.status = 'executed' AND NOT EXISTS (
       SELECT 1 FROM approval_votes v JOIN staff_users s ON s.id = v.staff_id
       WHERE v.request_id = NEW.id AND v.vote = 'approve' AND v.staff_id <> NEW.requested_by AND s.status = 'active') THEN
    RAISE EXCEPTION 'needs an approval from a second person' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approval_requests_check BEFORE UPDATE ON approval_requests FOR EACH ROW EXECUTE FUNCTION approval_request_check();

CREATE FUNCTION staff_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation'; END $$;
CREATE TRIGGER approval_requests_no_delete BEFORE DELETE ON approval_requests FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER approval_votes_append_only BEFORE UPDATE OR DELETE ON approval_votes FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Emergency stop switches, read by the customer site. Only an executed approval can change one.
CREATE TABLE kill_switches (
  key            text PRIMARY KEY CHECK (key IN ('pause_withdrawals', 'pause_deposits', 'pause_transfers', 'read_only_mode', 'pause_copy_trading')),
  engaged        boolean NOT NULL DEFAULT false,
  engaged_until  timestamptz,
  request_id     uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT engaged OR (engaged_until IS NOT NULL AND request_id IS NOT NULL))
);
INSERT INTO kill_switches (key) VALUES ('pause_withdrawals'), ('pause_deposits'), ('pause_transfers'), ('read_only_mode'), ('pause_copy_trading');
CREATE FUNCTION kill_switch_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_id IS DISTINCT FROM OLD.request_id AND NOT EXISTS (
       SELECT 1 FROM approval_requests r WHERE r.id = NEW.request_id AND r.kind = 'kill_switch' AND r.status = 'executed' AND r.payload ->> 'key' = NEW.key) THEN
    RAISE EXCEPTION 'switch changes need an executed two-person approval' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.request_id IS NOT DISTINCT FROM OLD.request_id AND NEW.engaged AND NOT OLD.engaged THEN
    RAISE EXCEPTION 'switch changes need an executed two-person approval' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kill_switches_check BEFORE UPDATE ON kill_switches FOR EACH ROW EXECUTE FUNCTION kill_switch_check();

-- Approved customer-data exports: downloadable once, by the requester, for a short time.
CREATE TABLE data_exports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id     uuid NOT NULL UNIQUE REFERENCES approval_requests(id) ON DELETE RESTRICT,
  staff_id       uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  customer_id    uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at     timestamptz NOT NULL,
  downloaded_at  timestamptz
);

-- Balance adjustments post against this system account (it may go negative; customers may not).
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment'));
-- An adjustment entry must point at the executed approval that allowed it.
ALTER TABLE journal_entries ADD CONSTRAINT journal_adjustment_needs_approval
  CHECK (kind <> 'adjustment' OR idempotency_key ~ '^adj:[0-9a-f-]{36}$') NOT VALID;
CREATE FUNCTION journal_adjustment_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'adjustment' AND NOT EXISTS (
       SELECT 1 FROM approval_requests r WHERE r.id = substring(NEW.idempotency_key from 5)::uuid AND r.kind = 'balance_adjustment' AND r.status = 'executed') THEN
    RAISE EXCEPTION 'balance adjustments need an executed two-person approval' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_adjustment_check BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION journal_adjustment_check();

-- Withdrawal approvals now come only from real staff (new rows; old test rows are left as they are).
ALTER TABLE withdrawal_approvals ADD CONSTRAINT withdrawal_approvals_staff FOREIGN KEY (approver_id) REFERENCES staff_users(id) NOT VALID;

-- Tamper-evident audit log: every row carries the hash of the row before it.
-- Editing, deleting or re-ordering any row breaks the chain (StaffRepo.verifyAudit finds where).
CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor      uuid,                                   -- staff id; NULL = system / command line
  action     text NOT NULL CHECK (action ~ '^[a-z_.]{3,60}$'),
  target     text CHECK (target IS NULL OR length(target) <= 200),
  details    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (length(details::text) <= 4000),
  ip         inet,
  prev_hash  char(64) NOT NULL,
  hash       char(64) NOT NULL
);
CREATE FUNCTION audit_row_hash(p_prev text, p_id bigint, p_at timestamptz, p_actor uuid, p_action text, p_target text, p_details jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', p_prev, p_id::text, to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), coalesce(p_actor::text, '-'), p_action, coalesce(p_target, '-'), p_details::text), 'UTF8')), 'hex')
$$;
CREATE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last text;
BEGIN
  PERFORM pg_advisory_xact_lock(735100);              -- one writer at a time keeps the chain straight
  SELECT hash INTO last FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last, repeat('0', 64));
  NEW.hash := audit_row_hash(NEW.prev_hash, NEW.id, NEW.at, NEW.actor, NEW.action, NEW.target, NEW.details);
  RETURN NEW;
END $$;
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_chain();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

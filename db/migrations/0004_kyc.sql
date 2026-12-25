-- Phase 5: verification (KYC) and anti-money-laundering (AML).
-- Personal data is sealed (AES-256-GCM, key id prefix, bound to the user id) before it reaches this database.
-- Document files are NOT stored here: they live encrypted in private storage; this table keeps only
-- a random storage key, the file's own sealed key, a SHA-256 and what the checks found.

-- One row per customer: personal details + economic profile (both sealed), phone.
CREATE TABLE kyc_profiles (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  personal_sealed    text CHECK (personal_sealed IS NULL OR personal_sealed ~ '^k[0-9]+:'),
  economic_sealed    text CHECK (economic_sealed IS NULL OR economic_sealed ~ '^k[0-9]+:'),
  residence_country  char(2) CHECK (residence_country IS NULL OR residence_country ~ '^[A-Z]{2}$'),
  nationality        char(2) CHECK (nationality IS NULL OR nationality ~ '^[A-Z]{2}$'),
  profile_at         timestamptz,                       -- personal + economic profile submitted
  phone_sealed       text CHECK (phone_sealed IS NULL OR phone_sealed ~ '^k[0-9]+:'),
  phone_hash         char(64),                          -- keyed HMAC of the number (find reuse without decrypting; not guessable without the key)
  phone_verified_at  timestamptz,
  phone_code_hash    char(64),
  phone_code_expires timestamptz,
  phone_code_tries   int NOT NULL DEFAULT 0 CHECK (phone_code_tries BETWEEN 0 AND 10),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((profile_at IS NULL) = (personal_sealed IS NULL)),
  CHECK (phone_verified_at IS NULL OR phone_sealed IS NOT NULL)
);

-- A set of uploaded files sent for one check (proof of identity, proof of residence).
CREATE TABLE kyc_submissions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind           text NOT NULL CHECK (kind IN ('identity', 'residence')),
  doc_type       text NOT NULL CHECK (doc_type IN ('passport', 'id_card', 'driving_licence', 'utility_bill', 'bank_statement', 'tax_letter')),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  vendor         text NOT NULL CHECK (vendor ~ '^[a-z0-9_]{2,32}$'),
  vendor_ref     text UNIQUE CHECK (vendor_ref IS NULL OR length(vendor_ref) <= 200),
  reject_reason  text CHECK (reject_reason IS NULL OR length(reject_reason) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK ((kind = 'identity') = (doc_type IN ('passport', 'id_card', 'driving_licence')))
);
-- At most one check of each kind waiting at a time (race-proof: double click = one submission).
CREATE UNIQUE INDEX kyc_submissions_one_pending ON kyc_submissions (user_id, kind) WHERE status = 'pending';
CREATE INDEX kyc_submissions_user ON kyc_submissions (user_id, kind, created_at DESC);

CREATE TABLE kyc_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submission_id  uuid REFERENCES kyc_submissions(id) ON DELETE RESTRICT,
  side           text NOT NULL CHECK (side IN ('front', 'back', 'page')),
  storage_key    char(64) NOT NULL UNIQUE CHECK (storage_key ~ '^[a-f0-9]{64}$'),
  key_sealed     text NOT NULL CHECK (key_sealed ~ '^k[0-9]+:'),
  sha256         char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime           text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes     int NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  scanner        text NOT NULL CHECK (scanner ~ '^[a-z0-9_-]{2,32}$'),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kyc_documents_user ON kyc_documents (user_id, created_at DESC);
CREATE INDEX kyc_documents_sha ON kyc_documents (sha256);

-- Name screening (sanctions / politically exposed persons). Stores the list entry, never a copy of the name.
CREATE TABLE screening_results (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  list_name   text NOT NULL CHECK (length(list_name) BETWEEN 1 AND 60),
  list_kind   text NOT NULL CHECK (list_kind IN ('sanctions', 'pep')),
  entry_id    text NOT NULL CHECK (length(entry_id) BETWEEN 1 AND 100),
  score       int NOT NULL CHECK (score BETWEEN 0 AND 100),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, list_name, entry_id)
);

-- AML cases for staff (Phase 6 admin app). Blocking cases stop money movement until closed.
CREATE TABLE aml_cases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  rule        text NOT NULL CHECK (rule IN ('sanctions_hit', 'pep_hit', 'large_deposit', 'structuring', 'rapid_withdrawal', 'high_risk_country', 'document_reuse', 'phone_reuse')),
  severity    text NOT NULL CHECK (severity IN ('review', 'block')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (length(details::text) <= 4000),
  opened_at   timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz,
  closed_by   uuid,
  close_note  text CHECK (close_note IS NULL OR length(close_note) <= 1000),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK (status = 'open' OR closed_by IS NOT NULL)
);
-- One open case per customer and rule: rules can run as often as they like without flooding staff.
CREATE UNIQUE INDEX aml_cases_one_open ON aml_cases (user_id, rule) WHERE status = 'open';
CREATE INDEX aml_cases_open ON aml_cases (status, opened_at) WHERE status = 'open';

-- Append-only history of everything above (who did what, when).
CREATE TABLE kyc_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind        text NOT NULL CHECK (kind ~ '^[a-z_.]{3,60}$'),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (length(details::text) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kyc_events_user ON kyc_events (user_id, id DESC);

CREATE FUNCTION kyc_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER kyc_events_append_only BEFORE UPDATE OR DELETE ON kyc_events FOR EACH ROW EXECUTE FUNCTION kyc_append_only();
-- A loose upload can be attached to a submission once (and only that column may change); attached files are fixed.
CREATE FUNCTION kyc_document_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.submission_id IS NOT NULL OR NEW.submission_id IS NULL
     OR (to_jsonb(NEW) - 'submission_id') <> (to_jsonb(OLD) - 'submission_id') THEN
    RAISE EXCEPTION 'kyc document fixed fields cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kyc_documents_check BEFORE UPDATE ON kyc_documents FOR EACH ROW EXECUTE FUNCTION kyc_document_check();
CREATE TRIGGER kyc_documents_no_delete BEFORE DELETE ON kyc_documents FOR EACH ROW
  WHEN (OLD.submission_id IS NOT NULL) EXECUTE FUNCTION kyc_append_only();
CREATE TRIGGER screening_append_only BEFORE UPDATE OR DELETE ON screening_results FOR EACH ROW EXECUTE FUNCTION kyc_append_only();

-- Decisions are final: pending → approved | rejected, never back; owner, kind and type never change.
CREATE FUNCTION kyc_submission_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind OR NEW.doc_type <> OLD.doc_type OR NEW.vendor <> OLD.vendor OR NEW.created_at <> OLD.created_at
     OR (OLD.vendor_ref IS NOT NULL AND NEW.vendor_ref IS DISTINCT FROM OLD.vendor_ref) THEN
    RAISE EXCEPTION 'kyc submission fixed fields cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'kyc decision % cannot change', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kyc_submissions_status BEFORE UPDATE ON kyc_submissions FOR EACH ROW EXECUTE FUNCTION kyc_submission_check();
CREATE TRIGGER kyc_submissions_no_delete BEFORE DELETE ON kyc_submissions FOR EACH ROW EXECUTE FUNCTION kyc_append_only();

-- Closed cases stay closed; a case's rule and owner never change.
CREATE FUNCTION aml_case_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.rule <> OLD.rule OR NEW.opened_at <> OLD.opened_at OR NEW.details <> OLD.details THEN
    RAISE EXCEPTION 'aml case fixed fields cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'closed' THEN RAISE EXCEPTION 'closed aml case cannot change' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aml_cases_check BEFORE UPDATE ON aml_cases FOR EACH ROW EXECUTE FUNCTION aml_case_check();
CREATE TRIGGER aml_cases_no_delete BEFORE DELETE ON aml_cases FOR EACH ROW EXECUTE FUNCTION kyc_append_only();

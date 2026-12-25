-- 0050: Production readiness centre and legal documents (owner's final brief, 2026-12-12).
--  * readiness_events: append-only history per readiness section: automatic check results, document uploads, the
--    two-admin "outside proof checked" sign-offs (and withdrawals), pen-test finding changes. No secrets, ever.
--    A sign-off row needs an EXECUTED 'readiness_verify' request for exactly that section and action.
--  * readiness_documents: proof documents (licence, bank letter, pen-test report...), stored encrypted on disk after a
--    virus scan. Rows are never changed except to mark one withdrawn (once); never deleted.
--  * pentest_findings: findings of the EXTERNAL penetration test, with severity and fix / retest status.
--  * legal_versions: legal texts with versions: draft -> in review -> approved (by a different person) -> published,
--    then superseded by the next published version or withdrawn. One published version per document and language.

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close', 'integration_settings', 'readiness_verify'));

CREATE TABLE readiness_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category    text NOT NULL CHECK (category ~ '^[a-z][a-z0-9_]{1,40}$'),
  kind        text NOT NULL CHECK (kind IN ('check', 'verified', 'withdrawn', 'document', 'finding')),
  ok          boolean,
  detail      text NOT NULL CHECK (length(detail) BETWEEN 1 AND 600),
  data        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object' AND length(data::text) <= 8000),
  staff_id    uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind IN ('verified', 'withdrawn')) = (request_id IS NOT NULL))
);
CREATE INDEX readiness_events_recent ON readiness_events (category, created_at DESC);
CREATE UNIQUE INDEX readiness_events_one_per_request ON readiness_events (request_id) WHERE request_id IS NOT NULL;
CREATE TRIGGER readiness_events_append_only BEFORE UPDATE OR DELETE ON readiness_events FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE FUNCTION readiness_events_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r approval_requests%ROWTYPE;
BEGIN
  IF NEW.request_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO r FROM approval_requests WHERE id = NEW.request_id;
  IF NOT FOUND OR r.kind <> 'readiness_verify' OR r.status <> 'executed' OR r.result IS NOT NULL
     OR r.payload ->> 'category' IS DISTINCT FROM NEW.category
     OR r.payload ->> 'action' IS DISTINCT FROM (CASE NEW.kind WHEN 'verified' THEN 'verify' ELSE 'withdraw' END) THEN
    RAISE EXCEPTION 'a readiness sign-off needs an executed two-person request for this section';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER readiness_events_check BEFORE INSERT ON readiness_events FOR EACH ROW EXECUTE FUNCTION readiness_events_check();

CREATE TABLE readiness_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category      text NOT NULL CHECK (category ~ '^[a-z][a-z0-9_]{1,40}$'),
  doc_kind      text NOT NULL CHECK (doc_kind ~ '^[a-z][a-z0-9_]{1,40}$'),
  title         text NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  reference     text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 120),
  storage_key   text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-z0-9/_-]{10,120}$'),
  key_sealed    text NOT NULL CHECK (length(key_sealed) BETWEEN 10 AND 400),
  mime          text NOT NULL CHECK (mime IN ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes    integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  expires_on    date,
  uploaded_by   uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz,
  withdrawn_by  uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))
);
CREATE INDEX readiness_documents_category ON readiness_documents (category, created_at DESC);

CREATE FUNCTION readiness_documents_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL
     OR (to_jsonb(NEW) - 'withdrawn_at' - 'withdrawn_by') <> (to_jsonb(OLD) - 'withdrawn_at' - 'withdrawn_by') THEN
    RAISE EXCEPTION 'a readiness document can only be withdrawn, once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER readiness_documents_fixed BEFORE UPDATE ON readiness_documents FOR EACH ROW EXECUTE FUNCTION readiness_documents_fixed();
CREATE TRIGGER readiness_documents_no_delete BEFORE DELETE ON readiness_documents FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE TABLE pentest_findings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref         text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9._-]{1,30}$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  severity    text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
  component   text NOT NULL CHECK (length(component) BETWEEN 2 AND 120),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixed', 'retest_passed', 'retest_failed', 'accepted')),
  note        text CHECK (note IS NULL OR length(note) <= 2000),
  created_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION pentest_findings_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ref <> OLD.ref OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at OR NEW.severity <> OLD.severity OR NEW.title <> OLD.title THEN
    RAISE EXCEPTION 'a finding''s reference, title and severity are fixed (add a new finding instead)';
  END IF;
  -- Only a retest closes a finding: fixed -> retest_passed / retest_failed; retest_failed -> fixed; open -> fixed / accepted.
  IF NOT ((OLD.status = 'open' AND NEW.status IN ('fixed', 'accepted'))
       OR (OLD.status = 'fixed' AND NEW.status IN ('retest_passed', 'retest_failed'))
       OR (OLD.status = 'retest_failed' AND NEW.status = 'fixed')
       OR (OLD.status = NEW.status AND NEW.status <> 'retest_passed')) THEN
    RAISE EXCEPTION 'finding status cannot go from % to %', OLD.status, NEW.status;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER pentest_findings_check BEFORE UPDATE ON pentest_findings FOR EACH ROW EXECUTE FUNCTION pentest_findings_check();
CREATE TRIGGER pentest_findings_no_delete BEFORE DELETE ON pentest_findings FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE TABLE legal_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL CHECK (slug ~ '^[a-z][a-z-]{1,40}$'),
  locale        text NOT NULL CHECK (locale IN ('en', 'bn')),
  version       integer NOT NULL CHECK (version BETWEEN 1 AND 100000),
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  body          text NOT NULL CHECK (length(body) BETWEEN 1 AND 100000),
  jurisdiction  text NOT NULL CHECK (length(jurisdiction) BETWEEN 2 AND 120),
  effective_on  date NOT NULL,
  change_note   text CHECK (change_note IS NULL OR length(change_note) <= 500),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'published', 'superseded', 'withdrawn')),
  created_by    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  submitted_at  timestamptz,
  reviewed_by   uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  reviewed_at   timestamptz,
  review_note   text CHECK (review_note IS NULL OR length(review_note) <= 500),
  published_by  uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  published_at  timestamptz,
  ended_at      timestamptz,
  UNIQUE (slug, locale, version),
  -- At most one published version per document and language (checked at the end of the publishing transaction).
  CONSTRAINT legal_one_published EXCLUDE USING btree (slug WITH =, locale WITH =) WHERE (status = 'published') DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX legal_versions_doc ON legal_versions (slug, locale, version DESC);

CREATE FUNCTION legal_versions_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.reviewed_by IS NOT NULL OR NEW.published_by IS NOT NULL OR NEW.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'a legal version starts as a draft';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.slug <> OLD.slug OR NEW.locale <> OLD.locale OR NEW.version <> OLD.version OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a legal version''s document, language, number and author are fixed';
  END IF;
  -- The text changes only while it is a draft.
  IF (NEW.title, NEW.body, NEW.jurisdiction, NEW.effective_on, NEW.change_note) IS DISTINCT FROM (OLD.title, OLD.body, OLD.jurisdiction, OLD.effective_on, OLD.change_note)
     AND NOT (OLD.status = 'draft' AND NEW.status = 'draft') THEN
    RAISE EXCEPTION 'only a draft can be edited (start a new version instead)';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'draft' AND NEW.status IN ('in_review', 'withdrawn'))
         OR (OLD.status = 'in_review' AND NEW.status IN ('draft', 'approved'))
         OR (OLD.status = 'approved' AND NEW.status IN ('published', 'withdrawn'))
         OR (OLD.status = 'published' AND NEW.status IN ('superseded', 'withdrawn'))) THEN
      RAISE EXCEPTION 'a legal version cannot go from % to %', OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'approved' AND (NEW.reviewed_by IS NULL OR NEW.reviewed_by = NEW.created_by) THEN
      RAISE EXCEPTION 'a different person must approve a legal text';
    END IF;
    IF NEW.status = 'published' AND (NEW.published_by IS NULL OR NEW.published_at IS NULL) THEN
      RAISE EXCEPTION 'publishing records who published it';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER legal_versions_check BEFORE INSERT OR UPDATE ON legal_versions FOR EACH ROW EXECUTE FUNCTION legal_versions_check();
CREATE TRIGGER legal_versions_no_delete BEFORE DELETE ON legal_versions FOR EACH ROW EXECUTE FUNCTION staff_append_only();

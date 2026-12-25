-- Step 27: regulatory and reconciliation reports. Each generated file is kept exactly as it was made, with who made
-- it and when; the database checks its SHA-256 and never lets it change or go away.
CREATE TABLE regulatory_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('reconciliation', 'client_funds', 'large_transactions', 'aml_summary')),
  period_from   date NOT NULL,
  period_to     date NOT NULL,
  params        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object' AND length(params::text) <= 2000),
  file_name     text NOT NULL CHECK (file_name ~ '^[a-z0-9][a-z0-9_.-]{4,99}$'),
  content_type  text NOT NULL CHECK (content_type IN ('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  body          bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 10000000),
  sha256        char(64) NOT NULL,
  row_count     integer NOT NULL CHECK (row_count >= 0),
  problems      integer NOT NULL DEFAULT 0 CHECK (problems >= 0),
  created_by    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to >= period_from AND period_to - period_from <= 366),
  CHECK (sha256 = encode(sha256(body), 'hex')),
  CHECK (kind = 'reconciliation' OR problems = 0)
);
CREATE INDEX regulatory_reports_recent ON regulatory_reports (created_at DESC);

CREATE FUNCTION regulatory_reports_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'regulatory reports are append-only' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER regulatory_reports_no_update BEFORE UPDATE OR DELETE ON regulatory_reports FOR EACH ROW EXECUTE FUNCTION regulatory_reports_fixed();
CREATE TRIGGER regulatory_reports_no_truncate BEFORE TRUNCATE ON regulatory_reports FOR EACH STATEMENT EXECUTE FUNCTION regulatory_reports_fixed();

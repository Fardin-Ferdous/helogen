-- Undo 0050. Refuses once a sign-off request exists or a legal text was published: approvals and the legal history
-- are kept for good.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM approval_requests WHERE kind = 'readiness_verify') THEN
    RAISE EXCEPTION 'readiness sign-off requests exist, so 0050 cannot be rolled back';
  END IF;
  IF EXISTS (SELECT 1 FROM legal_versions WHERE published_at IS NOT NULL) THEN
    RAISE EXCEPTION 'legal texts were published, so 0050 cannot be rolled back';
  END IF;
END $$;
DROP TABLE legal_versions;
DROP FUNCTION legal_versions_check();
DROP TABLE pentest_findings;
DROP FUNCTION pentest_findings_check();
DROP TABLE readiness_documents;
DROP FUNCTION readiness_documents_fixed();
DROP TABLE readiness_events;
DROP FUNCTION readiness_events_check();
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings', 'position_close', 'integration_settings'));

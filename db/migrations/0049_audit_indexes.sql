-- 0049_audit_indexes: two index fixes found in the system audit (2026-12-13). No data changes.
--
-- 1. withdrawals_user_recent (0036) is an exact copy of withdrawals_user (0003): both are (user_id, created_at DESC).
--    Every withdrawal insert and update paid for two identical indexes. The older one stays.
-- 2. kyc_documents is read by submission_id (staff review of one ID check) but had no index on it, so each review
--    scanned every document row.
DROP INDEX IF EXISTS withdrawals_user_recent;
CREATE INDEX IF NOT EXISTS kyc_documents_submission ON kyc_documents (submission_id);

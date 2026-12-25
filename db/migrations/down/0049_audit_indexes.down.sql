-- Undo 0049: puts the duplicate index back (0036's down drops it) and removes the submission index.
DROP INDEX IF EXISTS kyc_documents_submission;
CREATE INDEX IF NOT EXISTS withdrawals_user_recent ON withdrawals (user_id, created_at DESC);

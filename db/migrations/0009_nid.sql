-- 0009_nid: identity is checked with the national ID card (NID), and a person in the Admin CMS decides.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
--
-- Rules the DATABASE enforces here:
--  1. NID is an identity document type (front and back).
--  2. A manual decision records WHO decided; an approval also records the NID number (keyed hash only) and the
--     name as printed on the card (sealed).
--  3. One NID number can be approved for one customer only (a second account with the same NID is refused).
--  4. A decided submission never changes again.

ALTER TABLE kyc_submissions DROP CONSTRAINT kyc_submissions_doc_type_check;
ALTER TABLE kyc_submissions ADD CONSTRAINT kyc_submissions_doc_type_check
  CHECK (doc_type IN ('nid', 'passport', 'id_card', 'driving_licence', 'utility_bill', 'bank_statement', 'tax_letter'));
ALTER TABLE kyc_submissions DROP CONSTRAINT kyc_submissions_check1;
ALTER TABLE kyc_submissions ADD CONSTRAINT kyc_submissions_kind_doc_check
  CHECK ((kind = 'identity') = (doc_type IN ('nid', 'passport', 'id_card', 'driving_licence')));

ALTER TABLE kyc_submissions ADD COLUMN decided_by uuid REFERENCES staff_users(id) ON DELETE RESTRICT;
ALTER TABLE kyc_submissions ADD COLUMN doc_number_hash char(64) CHECK (doc_number_hash IS NULL OR doc_number_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE kyc_submissions ADD COLUMN name_on_doc_sealed text CHECK (name_on_doc_sealed IS NULL OR name_on_doc_sealed ~ '^k[0-9]+:');
ALTER TABLE kyc_submissions ADD CONSTRAINT kyc_submissions_manual_check
  CHECK (vendor <> 'manual' OR status = 'pending' OR decided_by IS NOT NULL);
ALTER TABLE kyc_submissions ADD CONSTRAINT kyc_submissions_nid_approved_check
  CHECK (NOT (vendor = 'manual' AND status = 'approved' AND doc_type = 'nid') OR (doc_number_hash IS NOT NULL AND name_on_doc_sealed IS NOT NULL));
CREATE UNIQUE INDEX kyc_submissions_one_nid ON kyc_submissions (doc_number_hash) WHERE status = 'approved' AND doc_number_hash IS NOT NULL;

CREATE FUNCTION kyc_submission_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' AND (NEW.status <> OLD.status OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
      OR NEW.doc_number_hash IS DISTINCT FROM OLD.doc_number_hash OR NEW.name_on_doc_sealed IS DISTINCT FROM OLD.name_on_doc_sealed) THEN
    RAISE EXCEPTION 'a verification decision cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind OR NEW.doc_type <> OLD.doc_type THEN
    RAISE EXCEPTION 'a verification submission cannot be moved' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kyc_submission_update_check BEFORE UPDATE ON kyc_submissions FOR EACH ROW EXECUTE FUNCTION kyc_submission_update_check();

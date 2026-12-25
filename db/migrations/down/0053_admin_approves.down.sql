-- Undo 0053: back to the two-person rules (the functions exactly as 0005, 0023 and 0050 wrote them).
DROP TRIGGER IF EXISTS withdrawals_admin_check ON withdrawals;
DROP FUNCTION IF EXISTS withdrawal_admin_check();
CREATE OR REPLACE FUNCTION approval_vote_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r approval_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM approval_requests WHERE id = NEW.request_id FOR UPDATE;
  IF r.requested_by = NEW.staff_id THEN RAISE EXCEPTION 'requester cannot vote on their own request' USING ERRCODE = 'check_violation'; END IF;
  IF r.status <> 'pending' OR r.expires_at < now() THEN RAISE EXCEPTION 'request is not open' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION approval_request_check() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE OR REPLACE FUNCTION manual_payments_check() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE OR REPLACE FUNCTION legal_versions_check() RETURNS trigger LANGUAGE plpgsql AS $$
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

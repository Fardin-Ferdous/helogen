-- Undo 0042. Refuses once a plan exists or a CPA was written.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM partner_plans) OR EXISTS (SELECT 1 FROM partner_cpa) OR EXISTS (SELECT 1 FROM partners WHERE plan_set_by IS NOT NULL) THEN
    RAISE EXCEPTION 'partner plans were used, so 0042 cannot be rolled back';
  END IF;
END $$;
DROP TABLE partner_cpa;
DROP FUNCTION partner_cpa_insert_check();
DROP FUNCTION partner_cpa_update_check();
DROP TRIGGER partner_commission_base_check ON partner_commissions;
DROP FUNCTION partner_commission_base_check();
DROP FUNCTION partner_deal_amount(uuid, bigint);
DROP FUNCTION partner_deal_income(bigint, boolean);
DROP TRIGGER partner_plan_set_check ON partners;
DROP FUNCTION partner_plan_set_check();
CREATE OR REPLACE FUNCTION partner_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE only_parent boolean := OLD.status = NEW.status
  AND (to_jsonb(NEW) - 'parent_id' - 'parent_set_by' - 'parent_set_at') = (to_jsonb(OLD) - 'parent_id' - 'parent_set_by' - 'parent_set_at');
BEGIN
  IF NOT (only_parent
       OR (OLD.status = NEW.status AND OLD.status = 'applied')
       OR (OLD.status = 'applied' AND NEW.status IN ('active', 'rejected'))
       OR (OLD.status = 'active' AND NEW.status = 'suspended')
       OR (OLD.status = 'suspended' AND NEW.status = 'active')) THEN
    RAISE EXCEPTION 'partner status cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'applied' AND NEW.decided_by IS NULL THEN
    RAISE EXCEPTION 'a partner decision needs a staff member' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION partner_parent_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE above int; below int; allowed int;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id THEN
    IF (NEW.parent_set_by, NEW.parent_set_at) IS DISTINCT FROM (OLD.parent_set_by, OLD.parent_set_at) THEN
      RAISE EXCEPTION 'who set the upline cannot change' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_set_by IS NULL THEN
    RAISE EXCEPTION 'an upline is set by a staff member' USING ERRCODE = 'check_violation';
  END IF;
  NEW.parent_set_at := now();
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.user_id THEN
    RAISE EXCEPTION 'a partner cannot be their own upline' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM partners p WHERE p.user_id = NEW.parent_id AND p.status = 'active') THEN
    RAISE EXCEPTION 'the upline must be an active partner' USING ERRCODE = 'check_violation';
  END IF;
  -- Partners above the new upline (the upline itself included); a loop when this partner is among them.
  WITH RECURSIVE up(id, n) AS (
    SELECT NEW.parent_id, 1
    UNION ALL SELECT p.parent_id, up.n + 1 FROM up JOIN partners p ON p.user_id = up.id WHERE p.parent_id IS NOT NULL AND up.n < 20)
  SELECT max(n), bool_or(id = NEW.user_id)::int INTO above, below FROM up;
  IF below = 1 THEN
    RAISE EXCEPTION 'that upline is below this partner (a loop)' USING ERRCODE = 'check_violation';
  END IF;
  -- Levels below this partner.
  WITH RECURSIVE down(id, n) AS (
    SELECT p.user_id, 1 FROM partners p WHERE p.parent_id = NEW.user_id
    UNION ALL SELECT p.user_id, down.n + 1 FROM down JOIN partners p ON p.parent_id = down.id WHERE down.n < 20)
  SELECT coalesce(max(n), 0) INTO below FROM down;
  SELECT count(*) + 1 INTO allowed FROM ib_level_splits;
  IF above + 1 + below > allowed THEN
    RAISE EXCEPTION 'the partner tree may be at most % levels deep', allowed USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE partners DROP COLUMN plan_set_at, DROP COLUMN plan_set_by, DROP COLUMN plan_code;
DROP TABLE partner_plans;
DROP FUNCTION partner_plan_kind_fixed();
DROP FUNCTION partner_rates_ok(jsonb, text);

-- Undo 0041. Refuses once an upline, a level share or an upline commission exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM partners WHERE parent_id IS NOT NULL OR parent_set_by IS NOT NULL) OR EXISTS (SELECT 1 FROM partner_commissions WHERE level > 0)
     OR EXISTS (SELECT 1 FROM ib_level_splits WHERE request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'partner levels were used, so 0041 cannot be rolled back';
  END IF;
END $$;
DROP TRIGGER partner_commission_insert_check ON partner_commissions;
DROP FUNCTION partner_commission_insert_check();
ALTER TABLE partner_commissions DROP CONSTRAINT partner_commissions_pkey;
ALTER TABLE partner_commissions ADD PRIMARY KEY (deal_id);
ALTER TABLE partner_commissions DROP CONSTRAINT partner_commissions_source_not_self, DROP CONSTRAINT partner_commissions_level_source,
  DROP COLUMN source_partner_id, DROP COLUMN level;
CREATE OR REPLACE FUNCTION partner_commission_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deal_id <> OLD.deal_id OR NEW.partner_id <> OLD.partner_id OR NEW.client_id <> OLD.client_id OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.volume_centilots <> OLD.volume_centilots OR NEW.release_at <> OLD.release_at THEN
    RAISE EXCEPTION 'commission terms cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'held' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'paid or blocked commission is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'paid' AND OLD.status = 'held' AND NEW.release_at > now() THEN
    RAISE EXCEPTION 'commission is paid only after its 30-day hold' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER partner_parent_check ON partners;
DROP FUNCTION partner_parent_check();
CREATE OR REPLACE FUNCTION partner_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT ((OLD.status = NEW.status AND OLD.status = 'applied')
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
DROP TRIGGER ib_level_splits_order ON ib_level_splits;
DROP FUNCTION ib_level_order_check();
DROP TABLE ib_level_splits;
DROP INDEX partners_parent;
ALTER TABLE partners DROP CONSTRAINT partners_not_own_parent, DROP COLUMN parent_set_at, DROP COLUMN parent_set_by, DROP COLUMN parent_id;

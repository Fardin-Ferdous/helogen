-- 0041: multi-level introducing brokers (Step 18).
--  * partners.parent_id: the partner above (the upline), set by staff (partners.manage, audited). The upline must be
--    an active partner; never the partner itself; never a loop; the tree is never deeper than the levels allowed.
--  * ib_level_splits: one row per level above the earning partner (1 = the direct upline). share_bp is the share of
--    the earning partner's commission paid IN ADDITION to the upline (the earning partner keeps all of theirs).
--    Two-person changes, history, never deleted. Levels can be added one at a time (at most 4); set 0 to stop paying.
--    Allowed tree depth = number of levels + 1.
--  * partner_commissions gains level (0 = the partner whose client traded) and source_partner_id (for level > 0:
--    the partner below whose client traded). One row per deal and level. Upline rows are written in the same
--    statement as the level-0 row, with the same 30-day hold, and only to ACTIVE uplines who are not the client.
-- Default (listed in REPORT.md): 2 levels deep (a partner and one sub-partner), 0 % to the upline.

ALTER TABLE partners
  ADD COLUMN parent_id uuid REFERENCES partners(user_id) ON DELETE RESTRICT,
  ADD COLUMN parent_set_by uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  ADD COLUMN parent_set_at timestamptz,
  ADD CONSTRAINT partners_not_own_parent CHECK (parent_id IS NULL OR parent_id <> user_id);
CREATE INDEX partners_parent ON partners (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE ib_level_splits (
  level       smallint PRIMARY KEY CHECK (level BETWEEN 1 AND 4),
  share_bp    integer NOT NULL DEFAULT 0 CHECK (share_bp BETWEEN 0 AND 5000),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ib_level_splits (level) VALUES (1);
CREATE TRIGGER ib_level_splits_check BEFORE INSERT OR UPDATE ON ib_level_splits FOR EACH ROW EXECUTE FUNCTION settings_change_check('ib_level_splits');
CREATE TRIGGER ib_level_splits_history AFTER INSERT OR UPDATE ON ib_level_splits FOR EACH ROW EXECUTE FUNCTION settings_history_add('ib_level_splits', 'level');
CREATE TRIGGER ib_level_splits_no_delete BEFORE DELETE ON ib_level_splits FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER ib_level_splits_no_truncate BEFORE TRUNCATE ON ib_level_splits FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
-- Levels are added in order (no gap).
CREATE FUNCTION ib_level_order_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.level > 1 AND NOT EXISTS (SELECT 1 FROM ib_level_splits WHERE level = NEW.level - 1) THEN
    RAISE EXCEPTION 'add levels one at a time' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ib_level_splits_order BEFORE INSERT ON ib_level_splits FOR EACH ROW EXECUTE FUNCTION ib_level_order_check();

-- Status rules as before; an upline change alone (same status) is also allowed (checked by partner_parent_check).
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

CREATE FUNCTION partner_parent_check() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER partner_parent_check BEFORE INSERT OR UPDATE ON partners FOR EACH ROW EXECUTE FUNCTION partner_parent_check();

ALTER TABLE partner_commissions
  ADD COLUMN level smallint NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 4),
  ADD COLUMN source_partner_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  ADD CONSTRAINT partner_commissions_level_source CHECK ((level = 0) = (source_partner_id IS NULL)),
  ADD CONSTRAINT partner_commissions_source_not_self CHECK (source_partner_id IS NULL OR source_partner_id <> partner_id);
ALTER TABLE partner_commissions DROP CONSTRAINT partner_commissions_pkey;
ALTER TABLE partner_commissions ADD PRIMARY KEY (deal_id, level);

CREATE OR REPLACE FUNCTION partner_commission_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deal_id <> OLD.deal_id OR NEW.partner_id <> OLD.partner_id OR NEW.client_id <> OLD.client_id OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.volume_centilots <> OLD.volume_centilots OR NEW.release_at <> OLD.release_at
     OR NEW.level <> OLD.level OR NEW.source_partner_id IS DISTINCT FROM OLD.source_partner_id THEN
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

-- An upline row copies its level-0 row: same deal, client, volume and hold; amount = share of it, rounded down;
-- written only while that level has a share, to the partner that many levels up.
-- Checked at commit (the level-0 row is written in the same statement).
CREATE FUNCTION partner_commission_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base partner_commissions%ROWTYPE; share int; up uuid; i int;
BEGIN
  IF NEW.level = 0 THEN RETURN NULL; END IF;
  SELECT * INTO base FROM partner_commissions WHERE deal_id = NEW.deal_id AND level = 0;
  SELECT s.share_bp INTO share FROM ib_level_splits s WHERE s.level = NEW.level;
  up := base.partner_id;
  FOR i IN 1..NEW.level LOOP
    SELECT p.parent_id INTO up FROM partners p WHERE p.user_id = up;
  END LOOP;
  IF base.deal_id IS NULL OR share IS NULL OR share = 0 OR up IS DISTINCT FROM NEW.partner_id
     OR NEW.client_id <> base.client_id OR NEW.volume_centilots <> base.volume_centilots OR NEW.release_at <> base.release_at
     OR NEW.source_partner_id <> base.partner_id OR NEW.amount_minor <> (base.amount_minor * share) / 10000 OR NEW.status <> 'held'
     OR NOT EXISTS (SELECT 1 FROM partners p WHERE p.user_id = NEW.partner_id AND p.status = 'active') THEN
    RAISE EXCEPTION 'an upline commission copies its level-0 commission at the set share' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER partner_commission_insert_check AFTER INSERT ON partner_commissions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION partner_commission_insert_check();

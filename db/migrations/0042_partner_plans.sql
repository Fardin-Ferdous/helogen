-- 0042: partner plans (Step 19).
--  * partner_plans: how a partner is paid. kind per_lot (USD cents per lot), revenue_share or spread_share (basis
--    points of what the broker earned on the deal: spread, commission and swap, or spread only), with optional rates
--    per symbol and account type, plus an optional CPA (a fixed USD amount once per client who is fully verified
--    and has deposited at least cpa_min_deposit_minor USD). Two-person changes, history, never deleted.
--  * partners.plan_code: the partner's plan, set by staff (partners.manage, audited). No plan = the partner's own
--    rate per lot, as before.
--  * partner_deal_amount(): the one place a deal's commission is worked out. Every level-0 commission row must equal
--    it (checked at commit), so no code path can write a different amount.
--    Revenue: for Helogen deals the booked broker income of that position (USD); for trading-server deals the
--    commission the client paid (the spread is not known there, so spread_share pays 0 on those). Never below 0.
--  * partner_cpa: one row per client ever (held 30 days, paid with the partner's commission, blocked with it).
-- Default (listed in REPORT.md): no plans; every partner keeps the per-lot rate staff set on approval.

CREATE FUNCTION partner_rates_ok(r jsonb, k text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(r) = 'array' AND jsonb_array_length(r) <= 200 AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(r) e
    WHERE jsonb_typeof(e) <> 'object'
       OR NOT (coalesce(e ->> 'symbol', '') ~ '^([A-Z0-9]{3,12}|\*)$')
       OR NOT (coalesce(e ->> 'type', '') ~ '^([a-z0-9_-]{1,30}|\*)$')
       OR jsonb_typeof(e -> 'rate') <> 'number' OR NOT ((e ->> 'rate') ~ '^\d{1,4}$')
       OR (e ->> 'rate')::int > CASE WHEN k = 'per_lot' THEN 2000 ELSE 5000 END
       OR (SELECT count(*) FROM jsonb_object_keys(e) x WHERE x NOT IN ('symbol', 'type', 'rate')) > 0)
  AND (SELECT count(*) FROM jsonb_array_elements(r) e) = (SELECT count(DISTINCT (e ->> 'symbol') || ':' || (e ->> 'type')) FROM jsonb_array_elements(r) e)
$$;

CREATE TABLE partner_plans (
  code                   text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9-]{1,30}$'),
  name                   text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  kind                   text NOT NULL CHECK (kind IN ('per_lot', 'revenue_share', 'spread_share')),
  -- per_lot: USD cents per 1.00 lot (0-2000); shares: basis points (0-5000 = 50 %).
  base_rate              integer NOT NULL CHECK (base_rate >= 0 AND base_rate <= CASE WHEN kind = 'per_lot' THEN 2000 ELSE 5000 END),
  rates                  jsonb NOT NULL DEFAULT '[]'::jsonb,
  cpa_minor              bigint NOT NULL DEFAULT 0 CHECK (cpa_minor BETWEEN 0 AND 100000),
  cpa_min_deposit_minor  bigint NOT NULL DEFAULT 10000 CHECK (cpa_min_deposit_minor BETWEEN 0 AND 100000000),
  request_id             uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_plans_rates_ok CHECK (partner_rates_ok(rates, kind))
);
CREATE TRIGGER partner_plans_check BEFORE INSERT OR UPDATE ON partner_plans FOR EACH ROW EXECUTE FUNCTION settings_change_check('partner_plans');
CREATE TRIGGER partner_plans_history AFTER INSERT OR UPDATE ON partner_plans FOR EACH ROW EXECUTE FUNCTION settings_history_add('partner_plans', 'code');
CREATE TRIGGER partner_plans_no_delete BEFORE DELETE ON partner_plans FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER partner_plans_no_truncate BEFORE TRUNCATE ON partner_plans FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
-- A plan keeps its kind (old commission rows were worked out with it).
CREATE FUNCTION partner_plan_kind_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN RAISE EXCEPTION 'a plan keeps its kind; make a new plan' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_plans_kind_fixed BEFORE UPDATE ON partner_plans FOR EACH ROW EXECUTE FUNCTION partner_plan_kind_fixed();

ALTER TABLE partners
  ADD COLUMN plan_code text REFERENCES partner_plans(code) ON DELETE RESTRICT,
  ADD COLUMN plan_set_by uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  ADD COLUMN plan_set_at timestamptz;

-- Status rules as before; an upline or plan change alone (same status) is also allowed.
CREATE OR REPLACE FUNCTION partner_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE only_links boolean := OLD.status = NEW.status
  AND (to_jsonb(NEW) - 'parent_id' - 'parent_set_by' - 'parent_set_at' - 'plan_code' - 'plan_set_by' - 'plan_set_at')
    = (to_jsonb(OLD) - 'parent_id' - 'parent_set_by' - 'parent_set_at' - 'plan_code' - 'plan_set_by' - 'plan_set_at');
BEGIN
  IF NOT (only_links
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

CREATE FUNCTION partner_plan_set_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.plan_code IS NOT DISTINCT FROM OLD.plan_code THEN
    IF (NEW.plan_set_by, NEW.plan_set_at) IS DISTINCT FROM (OLD.plan_set_by, OLD.plan_set_at) THEN
      RAISE EXCEPTION 'who set the plan cannot change' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.plan_code IS NULL THEN RETURN NEW; END IF;
  -- The writer names the staff member and clears the time (stamped here), so a write that leaves the old "who" in place is refused.
  IF NEW.plan_set_by IS NULL OR (TG_OP = 'UPDATE' AND NEW.plan_set_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a plan is set by a staff member' USING ERRCODE = 'check_violation';
  END IF;
  NEW.plan_set_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER partner_plan_set_check BEFORE INSERT OR UPDATE ON partners FOR EACH ROW EXECUTE FUNCTION partner_plan_set_check();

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
  -- Same rule as the plan: the writer names the staff member and clears the time, so an old "who" is never reused.
  IF NEW.parent_set_by IS NULL OR (TG_OP = 'UPDATE' AND NEW.parent_set_at IS NOT NULL) THEN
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

-- What the broker earned on a deal, in USD cents (0 when unknown or another currency). Spread only when p_spread.
CREATE FUNCTION partner_deal_income(p_deal bigint, p_spread boolean) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT greatest(0, coalesce(CASE
    WHEN td.currency <> 'USD' THEN 0
    WHEN td.source = 'helogen' THEN (SELECT sum(bi.amount_minor) FROM positions p JOIN broker_income bi ON bi.position_id = p.id
                                     WHERE p.trading_account_id = td.trading_account_id AND p.ticket = td.ticket AND bi.currency = 'USD'
                                       AND (NOT p_spread OR bi.kind = 'spread'))
    WHEN p_spread THEN 0
    ELSE -td.commission_minor END, 0))
  FROM trade_deals td WHERE td.id = p_deal
$$;

-- The commission a partner earns on one client deal (level 0). Rate priority: symbol + account type, symbol, account
-- type, then the plan's base rate. Capped at the column limit (20,000.00 USD).
CREATE FUNCTION partner_deal_amount(p_partner uuid, p_deal bigint) RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE pa partners%ROWTYPE; pl partner_plans%ROWTYPE; td trade_deals%ROWTYPE; ty text; rate bigint; v bigint;
BEGIN
  SELECT * INTO pa FROM partners WHERE user_id = p_partner;
  SELECT * INTO td FROM trade_deals WHERE id = p_deal;
  IF pa.user_id IS NULL OR td.id IS NULL THEN RETURN NULL; END IF;
  IF pa.plan_code IS NULL THEN
    RETURN least(2000000, (td.volume_centilots::bigint * coalesce(pa.rate_minor_per_lot, 0)) / 100);
  END IF;
  SELECT * INTO pl FROM partner_plans WHERE code = pa.plan_code;
  SELECT ta.type_id INTO ty FROM trading_accounts ta WHERE ta.id = td.trading_account_id;
  SELECT (e ->> 'rate')::bigint INTO rate FROM jsonb_array_elements(pl.rates) e
  WHERE (e ->> 'symbol' = td.symbol OR e ->> 'symbol' = '*') AND (e ->> 'type' = ty OR e ->> 'type' = '*')
  ORDER BY (e ->> 'symbol' = td.symbol) DESC, (e ->> 'type' = ty) DESC LIMIT 1;
  rate := coalesce(rate, pl.base_rate);
  IF pl.kind = 'per_lot' THEN v := (td.volume_centilots::bigint * rate) / 100;
  ELSE v := (partner_deal_income(p_deal, pl.kind = 'spread_share') * rate) / 10000;
  END IF;
  RETURN least(2000000, greatest(0, v));
END $$;

-- Every level-0 commission equals the plan's amount (checked at commit, beside the upline check from 0041).
CREATE FUNCTION partner_commission_base_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.level = 0 AND NEW.amount_minor IS DISTINCT FROM partner_deal_amount(NEW.partner_id, NEW.deal_id) THEN
    RAISE EXCEPTION 'a commission must match the partner''s plan' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER partner_commission_base_check AFTER INSERT ON partner_commissions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION partner_commission_base_check();

CREATE TABLE partner_cpa (
  client_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  partner_id    uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  plan_code     text NOT NULL REFERENCES partner_plans(code) ON DELETE RESTRICT,
  amount_minor  bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000),
  currency      char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  status        text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'paid', 'blocked')),
  release_at    timestamptz NOT NULL,
  paid_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (partner_id <> client_id),
  CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
  CHECK (release_at >= created_at + interval '30 days' - interval '1 minute')
);
CREATE INDEX partner_cpa_partner ON partner_cpa (partner_id, status, release_at);
CREATE FUNCTION partner_cpa_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pl partner_plans%ROWTYPE;
BEGIN
  SELECT p.* INTO pl FROM partner_plans p JOIN partners pa ON pa.plan_code = p.code WHERE pa.user_id = NEW.partner_id AND pa.status = 'active';
  IF pl.code IS NULL OR pl.code <> NEW.plan_code OR pl.cpa_minor = 0 OR NEW.amount_minor <> pl.cpa_minor OR NEW.status <> 'held'
     OR NOT EXISTS (SELECT 1 FROM referrals rf WHERE rf.referred_id = NEW.client_id AND rf.referrer_id = NEW.partner_id AND rf.kind = 'partner' AND rf.status = 'active')
     OR (SELECT coalesce(sum(d.amount_minor), 0) FROM deposits d WHERE d.user_id = NEW.client_id AND d.status = 'confirmed' AND d.currency = 'USD') < pl.cpa_min_deposit_minor THEN
    RAISE EXCEPTION 'a CPA reward needs the partner''s plan and a qualified client' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_cpa_insert_check BEFORE INSERT ON partner_cpa FOR EACH ROW EXECUTE FUNCTION partner_cpa_insert_check();
CREATE FUNCTION partner_cpa_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.client_id, NEW.partner_id, NEW.plan_code, NEW.amount_minor, NEW.currency, NEW.release_at, NEW.created_at)
     IS DISTINCT FROM (OLD.client_id, OLD.partner_id, OLD.plan_code, OLD.amount_minor, OLD.currency, OLD.release_at, OLD.created_at) THEN
    RAISE EXCEPTION 'CPA terms cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'held' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'paid or blocked CPA is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'paid' AND OLD.status = 'held' AND NEW.release_at > now() THEN
    RAISE EXCEPTION 'CPA is paid only after its 30-day hold' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_cpa_update_check BEFORE UPDATE ON partner_cpa FOR EACH ROW EXECUTE FUNCTION partner_cpa_update_check();
CREATE TRIGGER partner_cpa_no_delete BEFORE DELETE ON partner_cpa FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER partner_cpa_no_truncate BEFORE TRUNCATE ON partner_cpa FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- 0036: withdrawal limits (Step 12).
--  * withdrawal_limits: one row per verification level (none, basic, full). Amounts are USD cents, counted across all
--    currencies with the fixed limit rates (rounded up, so a limit is never under-counted). NULL = no limit.
--  * client_withdrawal_limits: one customer's own limits (looser or stricter). A NULL column keeps the level's value.
--    Switched off, never deleted.
--  * Both change only through an executed two-person trading_settings request (settings_change_check from 0025), and
--    every change is kept in settings_history.
--  * withdrawals gain kyc_level, usd_minor and limit_rate_micro_usd (the rate is saved with the withdrawal), fixed once
--    written. A trigger checks the limits BEFORE the withdrawal (and its hold) is written, under a per-customer lock, so
--    two requests at the same moment cannot both slip under a limit. Rejected and cancelled withdrawals do not count.
--    Day = the last 24 hours, month = the last 30 days.
-- Defaults (listed in REPORT.md): fully verified customers may withdraw up to USD 10,000 at once, USD 20,000 a day,
-- USD 100,000 in 30 days, 5 withdrawals a day. Other levels cannot withdraw at all (the verification rules already say so).

CREATE TABLE withdrawal_limits (
  kyc_level          text PRIMARY KEY CHECK (kyc_level IN ('none', 'basic', 'full')),
  per_tx_usd_minor   bigint CHECK (per_tx_usd_minor IS NULL OR per_tx_usd_minor BETWEEN 0 AND 100000000000),
  daily_usd_minor    bigint CHECK (daily_usd_minor IS NULL OR daily_usd_minor BETWEEN 0 AND 100000000000),
  monthly_usd_minor  bigint CHECK (monthly_usd_minor IS NULL OR monthly_usd_minor BETWEEN 0 AND 100000000000),
  daily_count        integer CHECK (daily_count IS NULL OR daily_count BETWEEN 0 AND 1000),
  request_id         uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO withdrawal_limits (kyc_level, per_tx_usd_minor, daily_usd_minor, monthly_usd_minor, daily_count) VALUES
  ('none', 0, 0, 0, 0),
  ('basic', 0, 0, 0, 0),
  ('full', 1000000, 2000000, 10000000, 5);
CREATE TRIGGER withdrawal_limits_check BEFORE INSERT OR UPDATE ON withdrawal_limits FOR EACH ROW EXECUTE FUNCTION settings_change_check('withdrawal_limits');
CREATE TRIGGER withdrawal_limits_history AFTER INSERT OR UPDATE ON withdrawal_limits FOR EACH ROW EXECUTE FUNCTION settings_history_add('withdrawal_limits', 'kyc_level');
CREATE TRIGGER withdrawal_limits_no_delete BEFORE DELETE ON withdrawal_limits FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER withdrawal_limits_no_truncate BEFORE TRUNCATE ON withdrawal_limits FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

CREATE TABLE client_withdrawal_limits (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  per_tx_usd_minor   bigint CHECK (per_tx_usd_minor IS NULL OR per_tx_usd_minor BETWEEN 0 AND 100000000000),
  daily_usd_minor    bigint CHECK (daily_usd_minor IS NULL OR daily_usd_minor BETWEEN 0 AND 100000000000),
  monthly_usd_minor  bigint CHECK (monthly_usd_minor IS NULL OR monthly_usd_minor BETWEEN 0 AND 100000000000),
  daily_count        integer CHECK (daily_count IS NULL OR daily_count BETWEEN 0 AND 1000),
  active             boolean NOT NULL DEFAULT true,
  note               text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  request_id         uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER client_withdrawal_limits_check BEFORE INSERT OR UPDATE ON client_withdrawal_limits FOR EACH ROW EXECUTE FUNCTION settings_change_check('client_withdrawal_limits');
CREATE TRIGGER client_withdrawal_limits_history AFTER INSERT OR UPDATE ON client_withdrawal_limits FOR EACH ROW EXECUTE FUNCTION settings_history_add('client_withdrawal_limits', 'user_id');
CREATE TRIGGER client_withdrawal_limits_no_delete BEFORE DELETE ON client_withdrawal_limits FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER client_withdrawal_limits_no_truncate BEFORE TRUNCATE ON client_withdrawal_limits FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Older withdrawals have no level or USD amount: they count at their own amount (all were USD).
ALTER TABLE withdrawals
  ADD COLUMN kyc_level text CHECK (kyc_level IS NULL OR kyc_level IN ('none', 'basic', 'full')),
  ADD COLUMN usd_minor bigint CHECK (usd_minor IS NULL OR usd_minor >= 0),
  ADD COLUMN limit_rate_micro_usd bigint CHECK (limit_rate_micro_usd IS NULL OR limit_rate_micro_usd > 0),
  ADD CONSTRAINT withdrawals_limit_fields CHECK ((usd_minor IS NULL) = (limit_rate_micro_usd IS NULL) AND (usd_minor IS NULL) = (kyc_level IS NULL));

CREATE FUNCTION withdrawal_limit_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  t withdrawal_limits%ROWTYPE;
  c client_withdrawal_limits%ROWTYPE;
  used_day bigint; used_month bigint; n_day integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.kyc_level IS DISTINCT FROM OLD.kyc_level OR NEW.usd_minor IS DISTINCT FROM OLD.usd_minor OR NEW.limit_rate_micro_usd IS DISTINCT FROM OLD.limit_rate_micro_usd THEN
      RAISE EXCEPTION 'a withdrawal''s limit fields are fixed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kyc_level IS NULL OR NEW.usd_minor IS NULL THEN
    RAISE EXCEPTION 'withdrawal_limit_unknown: a withdrawal needs the verification level and its USD amount' USING ERRCODE = 'check_violation';
  END IF;
  -- The amount in USD must match the saved rate (rounded up), so the counted amount cannot be made smaller.
  IF NEW.usd_minor <> (NEW.amount_minor * NEW.limit_rate_micro_usd + 9999) / 10000 THEN
    RAISE EXCEPTION 'withdrawal_limit_unknown: the USD amount does not match the saved rate' USING ERRCODE = 'check_violation';
  END IF;
  -- A repeat of the same request is answered by ON CONFLICT in the statement; it is not counted twice.
  IF EXISTS (SELECT 1 FROM withdrawals w WHERE w.idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('withdrawal-limit:' || NEW.user_id::text, 0));
  SELECT * INTO t FROM withdrawal_limits WHERE kyc_level = NEW.kyc_level;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_limit_unknown: no limits for this level' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO c FROM client_withdrawal_limits WHERE user_id = NEW.user_id AND active;
  IF NEW.usd_minor > coalesce(c.per_tx_usd_minor, t.per_tx_usd_minor, NEW.usd_minor) THEN
    RAISE EXCEPTION 'withdrawal_limit_per_tx' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(coalesce(w.usd_minor, w.amount_minor)) FILTER (WHERE w.created_at > now() - interval '24 hours'), 0),
         coalesce(sum(coalesce(w.usd_minor, w.amount_minor)), 0),
         count(*) FILTER (WHERE w.created_at > now() - interval '24 hours')
    INTO used_day, used_month, n_day
    FROM withdrawals w WHERE w.user_id = NEW.user_id AND w.status NOT IN ('rejected', 'cancelled') AND w.created_at > now() - interval '30 days';
  IF n_day + 1 > coalesce(c.daily_count, t.daily_count, n_day + 1) THEN
    RAISE EXCEPTION 'withdrawal_limit_count' USING ERRCODE = 'check_violation';
  END IF;
  IF used_day + NEW.usd_minor > coalesce(c.daily_usd_minor, t.daily_usd_minor, used_day + NEW.usd_minor) THEN
    RAISE EXCEPTION 'withdrawal_limit_daily' USING ERRCODE = 'check_violation';
  END IF;
  IF used_month + NEW.usd_minor > coalesce(c.monthly_usd_minor, t.monthly_usd_minor, used_month + NEW.usd_minor) THEN
    RAISE EXCEPTION 'withdrawal_limit_monthly' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_limit BEFORE INSERT OR UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_limit_check();
CREATE INDEX withdrawals_user_recent ON withdrawals (user_id, created_at DESC);

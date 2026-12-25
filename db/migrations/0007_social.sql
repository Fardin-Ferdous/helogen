-- 0007_social: social (copy) trading — strategies, investments, copied deals, high-water-mark commission.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
--
-- Money rules the DATABASE enforces here (not only the code):
--  1. An investor's copy money lives in its own ledger account ("investment"), owned by the investor, never negative.
--  2. Copied results move between the investment and a house account ("copy_pnl") through normal journal entries.
--  3. Nobody can copy their own strategy; one active copy per investor and strategy.
--  4. The commission rate is fixed for each investment when it starts (a provider cannot raise it later).
--  5. A deal is copied into an investment at most once; a commission period is settled at most once.
--  6. Copied deals, settlements and the high-water mark history are append-only (only status/HWM move forward).
--  7. Test trades on REAL accounts (to try copy trading in development) need the development flag row; production never has it.

/* ---------------- ledger: new account and entry kinds ---------------- */
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment', 'investment', 'copy_pnl'));
-- Customer-owned kinds (wallet, trading, investment) have an owner and can never go negative.
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_owner_check CHECK ((kind IN ('wallet', 'trading', 'investment')) = (user_id IS NOT NULL));
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_check1;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_no_negative_check CHECK (kind NOT IN ('wallet', 'trading', 'investment') OR NOT allow_negative);

ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_kind_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_kind_check
  CHECK (kind IN ('deposit', 'withdrawal_hold', 'withdrawal_release', 'withdrawal_payout', 'transfer', 'adjustment', 'copy_start', 'copy_pnl', 'copy_fee', 'copy_stop'));

/* ---------------- development flag (never set in production) ---------------- */
CREATE TABLE system_flags (
  key    text PRIMARY KEY CHECK (key ~ '^[a-z_]{3,40}$'),
  value  text NOT NULL CHECK (length(value) <= 40),
  set_at timestamptz NOT NULL DEFAULT now()
);

-- Closed trades: a third source "test_server" — test trades on real accounts, only while the development flag is on.
ALTER TABLE trade_deals DROP CONSTRAINT trade_deals_source_check;
ALTER TABLE trade_deals ADD CONSTRAINT trade_deals_source_check CHECK (source IN ('demo_sim', 'trading_server', 'test_server'));
CREATE OR REPLACE FUNCTION trade_deal_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT kind, currency INTO a FROM trading_accounts WHERE id = NEW.trading_account_id;
  IF a.currency <> NEW.currency THEN
    RAISE EXCEPTION 'deal currency must match the account currency' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.source = 'demo_sim' AND a.kind <> 'demo' THEN
    RAISE EXCEPTION 'test trades are only allowed on demo accounts' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.source = 'test_server' AND (a.kind <> 'real' OR NOT EXISTS (SELECT 1 FROM system_flags WHERE key = 'test_trades' AND value = 'on')) THEN
    RAISE EXCEPTION 'test trades on real accounts need the development flag' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

/* ---------------- strategies (providers) ---------------- */
CREATE TABLE strategies (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  trading_account_id  uuid NOT NULL UNIQUE REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  name                text NOT NULL CHECK (length(name) BETWEEN 3 AND 40),
  description         text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  -- Performance fee in basis points: 0–50 % in whole percent.
  commission_bp       integer NOT NULL CHECK (commission_bp BETWEEN 0 AND 5000 AND commission_bp % 100 = 0),
  min_investment_minor bigint NOT NULL CHECK (min_investment_minor BETWEEN 1000 AND 100000000),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE UNIQUE INDEX strategies_name_once ON strategies (lower(name)) WHERE status = 'active';

-- A strategy runs on the provider's own, active, REAL account, in that account's currency.
CREATE FUNCTION strategy_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM trading_accounts t WHERE t.id = NEW.trading_account_id AND t.user_id = NEW.user_id
                   AND t.kind = 'real' AND t.status = 'active' AND t.currency = NEW.currency) THEN
    RAISE EXCEPTION 'a strategy needs the provider''s own active real account in the same currency' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER strategy_check BEFORE INSERT ON strategies FOR EACH ROW EXECUTE FUNCTION strategy_check();

CREATE FUNCTION strategy_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.trading_account_id <> OLD.trading_account_id OR NEW.currency <> OLD.currency OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'strategy owner, account and currency cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'closed' AND NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'a closed strategy cannot reopen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER strategy_update_check BEFORE UPDATE ON strategies FOR EACH ROW EXECUTE FUNCTION strategy_update_check();
CREATE TRIGGER strategies_no_delete BEFORE DELETE ON strategies FOR EACH ROW EXECUTE FUNCTION ledger_append_only();

/* ---------------- investments (investors copying a strategy) ---------------- */
CREATE TABLE investments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  strategy_id        uuid NOT NULL REFERENCES strategies(id) ON DELETE RESTRICT,
  ledger_account_id  uuid NOT NULL UNIQUE REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  currency           char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  commission_bp      integer NOT NULL CHECK (commission_bp BETWEEN 0 AND 5000),
  invested_minor     bigint NOT NULL CHECK (invested_minor > 0),
  -- High-water mark: commission is only charged on equity above it; it never goes down.
  hwm_minor          bigint NOT NULL CHECK (hwm_minor > 0),
  stop_loss_minor    bigint CHECK (stop_loss_minor IS NULL OR stop_loss_minor >= 0),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  close_reason       text CHECK (close_reason IS NULL OR close_reason IN ('investor', 'stop_loss', 'strategy_closed', 'empty')),
  idempotency_key    text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  started_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND close_reason IS NOT NULL)),
  CHECK (stop_loss_minor IS NULL OR stop_loss_minor < invested_minor)
);
CREATE UNIQUE INDEX investments_one_active ON investments (user_id, strategy_id) WHERE status = 'active';
CREATE INDEX investments_strategy ON investments (strategy_id, status);

CREATE FUNCTION investment_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT user_id, status, currency, commission_bp INTO s FROM strategies WHERE id = NEW.strategy_id;
  IF s.user_id = NEW.user_id THEN
    RAISE EXCEPTION 'nobody can copy their own strategy' USING ERRCODE = 'check_violation';
  END IF;
  IF s.status <> 'active' OR s.currency <> NEW.currency OR s.commission_bp <> NEW.commission_bp THEN
    RAISE EXCEPTION 'investment must match an active strategy (currency and commission)' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM ledger_accounts a WHERE a.id = NEW.ledger_account_id AND a.kind = 'investment' AND a.user_id = NEW.user_id AND a.currency = NEW.currency) THEN
    RAISE EXCEPTION 'investment needs its own investment ledger account' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER investment_check BEFORE INSERT ON investments FOR EACH ROW EXECUTE FUNCTION investment_check();

-- Only status (active → closed, once) and the high-water mark (upwards) may change.
CREATE FUNCTION investment_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.strategy_id <> OLD.strategy_id OR NEW.ledger_account_id <> OLD.ledger_account_id
     OR NEW.currency <> OLD.currency OR NEW.commission_bp <> OLD.commission_bp OR NEW.invested_minor <> OLD.invested_minor
     OR NEW.stop_loss_minor IS DISTINCT FROM OLD.stop_loss_minor OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.started_at <> OLD.started_at THEN
    RAISE EXCEPTION 'investment terms cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.hwm_minor < OLD.hwm_minor THEN
    RAISE EXCEPTION 'high-water mark never goes down' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'closed' AND (NEW.status <> 'closed' OR NEW.hwm_minor <> OLD.hwm_minor OR NEW.closed_at <> OLD.closed_at OR NEW.close_reason <> OLD.close_reason) THEN
    RAISE EXCEPTION 'a closed investment cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER investment_update_check BEFORE UPDATE ON investments FOR EACH ROW EXECUTE FUNCTION investment_update_check();
CREATE TRIGGER investments_no_delete BEFORE DELETE ON investments FOR EACH ROW EXECUTE FUNCTION ledger_append_only();

/* ---------------- copied deals and commission settlements ---------------- */
CREATE TABLE copy_deals (
  id                bigserial PRIMARY KEY,
  investment_id     uuid NOT NULL REFERENCES investments(id) ON DELETE RESTRICT,
  source_deal_id    bigint NOT NULL REFERENCES trade_deals(id) ON DELETE RESTRICT,
  -- 0 = too small to copy at this size (recorded so it is never looked at again).
  volume_centilots  integer NOT NULL CHECK (volume_centilots BETWEEN 0 AND 100000),
  pnl_minor         bigint NOT NULL,
  equity_before     bigint NOT NULL CHECK (equity_before >= 0),
  strategy_equity   bigint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (investment_id, source_deal_id),
  CHECK (equity_before + pnl_minor >= 0),
  CHECK (volume_centilots > 0 OR pnl_minor = 0)
);
CREATE INDEX copy_deals_investment ON copy_deals (investment_id, id DESC);
CREATE TRIGGER copy_deals_append_only BEFORE UPDATE OR DELETE ON copy_deals FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER copy_deals_no_truncate BEFORE TRUNCATE ON copy_deals EXECUTE FUNCTION ledger_append_only();

CREATE TABLE commission_settlements (
  id             bigserial PRIMARY KEY,
  investment_id  uuid NOT NULL REFERENCES investments(id) ON DELETE RESTRICT,
  period_key     text NOT NULL CHECK (period_key ~ '^(\d{4}-W\d{2}|close)$'),
  equity_minor   bigint NOT NULL CHECK (equity_minor >= 0),
  hwm_before     bigint NOT NULL,
  fee_minor      bigint NOT NULL CHECK (fee_minor >= 0),
  hwm_after      bigint NOT NULL,
  settled_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (investment_id, period_key),
  CHECK (hwm_after >= hwm_before),
  -- A fee only on profit above the high-water mark.
  CHECK (fee_minor = 0 OR equity_minor > hwm_before),
  CHECK (fee_minor <= greatest(equity_minor - hwm_before, 0))
);
CREATE TRIGGER commission_settlements_append_only BEFORE UPDATE OR DELETE ON commission_settlements FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER commission_settlements_no_truncate BEFORE TRUNCATE ON commission_settlements EXECUTE FUNCTION ledger_append_only();

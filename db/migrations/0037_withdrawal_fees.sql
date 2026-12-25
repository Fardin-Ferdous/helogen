-- 0037: withdrawal fees (Step 13).
--  * withdrawal_fees: one row per scope '<channel>:<CUR>' (channel = bank, card, bkash, nagad, crypto, or 'default' for
--    every channel of that currency). fee = fixed_minor + percent of the amount (basis points, the percent part rounded
--    DOWN to the minor unit, so a customer never pays more than the stated percent), then capped at max_minor if set.
--    Two-person changes (settings_change_check), history in settings_history, never deleted (set to 0 instead).
--  * withdrawal_fee_for(): the one place the fee is worked out; the app shows it before the customer confirms, and the
--    trigger on withdrawals works it out again: a fee that does not match (the rule changed meanwhile) is refused.
--  * withdrawals gain fee_minor (part of the amount; the customer receives amount - fee) and fee_scope, fixed once
--    written. The whole amount is held. Payouts send amount - fee. On completion the hold pays amount - fee to the
--    provider's clearing account and the fee to the new house account fee_income:<CUR>. A rejected or cancelled
--    withdrawal returns the whole amount, fee included (no fee was taken).
-- Default (listed in REPORT.md): no fee (0) for every channel and currency until the owner sets one.

ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment', 'investment', 'copy_pnl', 'promo', 'trading_pnl', 'fee_income'));

CREATE TABLE withdrawal_fees (
  scope         text PRIMARY KEY CHECK (scope ~ '^(default|bank|card|bkash|nagad|crypto):[A-Z]{3}$'),
  fixed_minor   bigint NOT NULL DEFAULT 0 CHECK (fixed_minor BETWEEN 0 AND 100000000),
  percent_bp    integer NOT NULL DEFAULT 0 CHECK (percent_bp BETWEEN 0 AND 1000),
  max_minor     bigint CHECK (max_minor IS NULL OR max_minor BETWEEN 0 AND 100000000),
  request_id    uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO withdrawal_fees (scope) VALUES ('default:USD'), ('default:EUR'), ('default:GBP');
CREATE TRIGGER withdrawal_fees_check BEFORE INSERT OR UPDATE ON withdrawal_fees FOR EACH ROW EXECUTE FUNCTION settings_change_check('withdrawal_fees');
CREATE TRIGGER withdrawal_fees_history AFTER INSERT OR UPDATE ON withdrawal_fees FOR EACH ROW EXECUTE FUNCTION settings_history_add('withdrawal_fees', 'scope');
CREATE TRIGGER withdrawal_fees_no_delete BEFORE DELETE ON withdrawal_fees FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER withdrawal_fees_no_truncate BEFORE TRUNCATE ON withdrawal_fees FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- The fee for an amount: the channel's own row, else the currency's default row, else no fee.
CREATE FUNCTION withdrawal_fee_for(p_channel text, p_currency text, p_amount bigint, OUT fee bigint, OUT scope text) LANGUAGE plpgsql STABLE AS $$
DECLARE r withdrawal_fees%ROWTYPE;
BEGIN
  SELECT * INTO r FROM withdrawal_fees f WHERE f.scope = coalesce(p_channel, 'default') || ':' || p_currency;
  IF NOT FOUND THEN SELECT * INTO r FROM withdrawal_fees f WHERE f.scope = 'default:' || p_currency; END IF;
  IF NOT FOUND THEN fee := 0; scope := NULL; RETURN; END IF;
  fee := r.fixed_minor + (p_amount * r.percent_bp) / 10000;
  IF r.max_minor IS NOT NULL AND fee > r.max_minor THEN fee := r.max_minor; END IF;
  scope := r.scope;
END $$;

ALTER TABLE withdrawals
  ADD COLUMN fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  ADD COLUMN fee_scope text CHECK (fee_scope IS NULL OR length(fee_scope) <= 20),
  ADD CONSTRAINT withdrawals_fee_below_amount CHECK (fee_minor < amount_minor);

CREATE FUNCTION withdrawal_fee_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.fee_minor IS DISTINCT FROM OLD.fee_minor OR NEW.fee_scope IS DISTINCT FROM OLD.fee_scope THEN
      RAISE EXCEPTION 'a withdrawal''s fee is fixed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- A repeat of the same request is answered by ON CONFLICT in the statement.
  IF EXISTS (SELECT 1 FROM withdrawals w WHERE w.idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;
  SELECT * INTO f FROM withdrawal_fee_for(NEW.payout_channel, NEW.currency, NEW.amount_minor);
  IF f.fee >= NEW.amount_minor THEN
    RAISE EXCEPTION 'withdrawal_fee_too_big' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.fee_minor <> f.fee OR NEW.fee_scope IS DISTINCT FROM f.scope THEN
    RAISE EXCEPTION 'withdrawal_fee_changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
-- Named to run after the other row checks (triggers run in name order), so they report first.
CREATE TRIGGER withdrawals_zfee BEFORE INSERT OR UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_fee_check();

-- Payouts send the amount after the fee.
CREATE OR REPLACE FUNCTION payout_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM withdrawals w WHERE w.id = NEW.withdrawal_id AND w.status = 'approved' AND w.payout_channel = NEW.channel
                   AND w.amount_minor - w.fee_minor = NEW.amount_minor AND w.currency = NEW.currency)
     OR NEW.status <> 'queued' OR NEW.provider IS NOT NULL OR NEW.provider_ref IS NOT NULL OR NEW.attempts <> 0
     OR NEW.idempotency_key <> 'po:' || NEW.withdrawal_id THEN
    RAISE EXCEPTION 'a payout copies an approved withdrawal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION withdrawal_payout_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND NEW.payout_channel IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.status <> 'approved') THEN
    INSERT INTO payouts (withdrawal_id, channel, amount_minor, currency, idempotency_key)
    VALUES (NEW.id, NEW.payout_channel, NEW.amount_minor - NEW.fee_minor, NEW.currency, 'po:' || NEW.id) ON CONFLICT (withdrawal_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

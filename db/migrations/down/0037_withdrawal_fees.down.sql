-- Undo 0037. Refuses once a fee was set or charged, or fee income was booked.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM withdrawal_fees WHERE request_id IS NOT NULL) OR EXISTS (SELECT 1 FROM withdrawals WHERE fee_minor > 0 OR fee_scope IS NOT NULL)
     OR EXISTS (SELECT 1 FROM ledger_accounts WHERE kind = 'fee_income') THEN
    RAISE EXCEPTION 'withdrawal fees were used, so 0037 cannot be rolled back';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION withdrawal_payout_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND NEW.payout_channel IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.status <> 'approved') THEN
    INSERT INTO payouts (withdrawal_id, channel, amount_minor, currency, idempotency_key)
    VALUES (NEW.id, NEW.payout_channel, NEW.amount_minor, NEW.currency, 'po:' || NEW.id) ON CONFLICT (withdrawal_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION payout_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM withdrawals w WHERE w.id = NEW.withdrawal_id AND w.status = 'approved' AND w.payout_channel = NEW.channel
                   AND w.amount_minor = NEW.amount_minor AND w.currency = NEW.currency)
     OR NEW.status <> 'queued' OR NEW.provider IS NOT NULL OR NEW.provider_ref IS NOT NULL OR NEW.attempts <> 0
     OR NEW.idempotency_key <> 'po:' || NEW.withdrawal_id THEN
    RAISE EXCEPTION 'a payout copies an approved withdrawal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER withdrawals_zfee ON withdrawals;
DROP FUNCTION withdrawal_fee_check();
ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_fee_below_amount, DROP COLUMN fee_scope, DROP COLUMN fee_minor;
DROP FUNCTION withdrawal_fee_for(text, text, bigint);
DROP TABLE withdrawal_fees;
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment', 'investment', 'copy_pnl', 'promo', 'trading_pnl'));

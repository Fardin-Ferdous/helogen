-- Step 14: money behind open trades. Before, a trading account with any open trade could not send money out at all.
-- Now a withdrawal or a transfer out of a trading account may take only free margin:
--   balance - amount + floating loss - used margin >= 0      (floating profit is not counted)
-- The server values the open trades at live prices and checks the full rule in the same statement, under the trading
-- account's row lock, against the exact set of open trades it valued (trades opening or closing take the same lock).
-- The database cannot see prices, so it checks the part it can on every insert: after the amount leaves, the balance
-- still covers the margin of the open trades. A direct insert that skips the server check is refused by this.

CREATE FUNCTION trading_margin_guard(p_ledger_account uuid, p_amount bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t uuid; bal bigint; used bigint;
BEGIN
  SELECT a.trading_account_id INTO t FROM ledger_accounts a WHERE a.id = p_ledger_account AND a.kind = 'trading';
  IF t IS NULL THEN RETURN; END IF;
  -- Same lock as opening and closing trades: one change at a time per trading account.
  PERFORM 1 FROM trading_accounts WHERE id = t FOR UPDATE;
  SELECT coalesce(sum(p.margin_minor), 0) INTO used FROM positions p WHERE p.trading_account_id = t AND p.status = 'open';
  IF used = 0 THEN RETURN; END IF;
  SELECT b.balance INTO bal FROM ledger_balances b WHERE b.account_id = p_ledger_account;
  IF coalesce(bal, 0) - p_amount < used THEN
    RAISE EXCEPTION 'free_margin_short' USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE FUNCTION withdrawal_margin_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A repeat of the same request is answered by ON CONFLICT in the statement.
  IF EXISTS (SELECT 1 FROM withdrawals w WHERE w.idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;
  PERFORM trading_margin_guard(NEW.account_id, NEW.amount_minor);
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_margin BEFORE INSERT ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_margin_check();

CREATE FUNCTION transfer_margin_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM transfers x WHERE x.idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;
  PERFORM trading_margin_guard(NEW.from_account_id, NEW.amount_minor);
  RETURN NEW;
END $$;
CREATE TRIGGER transfers_margin BEFORE INSERT ON transfers FOR EACH ROW EXECUTE FUNCTION transfer_margin_check();

-- 0043: partner payouts (Step 20).
-- Partner earnings (commission and CPA) are paid into the partner's USD wallet. A partner who never deposited has no
-- deposit route to withdraw to, so earnings may also leave through a payout method that sends to a destination the
-- customer gives (bank, bKash, Nagad, crypto; never a card, which only refunds a card payment). Such a withdrawal has
-- route 'earnings:<method>' and goes through the normal flow: hold, limits, fee, approvals, payout provider, re-auth.
-- The database checks it: only from the partner's own USD wallet, only with a destination payout, and at most the
-- earnings paid so far minus earnings withdrawals not rejected or cancelled (counted under a per-customer lock).

CREATE FUNCTION partner_earnings_available(p_user uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (SELECT coalesce(sum(amount_minor), 0) FROM partner_commissions WHERE partner_id = p_user AND status = 'paid')
       + (SELECT coalesce(sum(amount_minor), 0) FROM partner_cpa WHERE partner_id = p_user AND status = 'paid')
       - (SELECT coalesce(sum(amount_minor), 0) FROM withdrawals WHERE user_id = p_user AND route LIKE 'earnings:%' AND status NOT IN ('rejected', 'cancelled'))
$$;

CREATE FUNCTION withdrawal_earnings_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.route LIKE 'earnings:%') <> (NEW.route LIKE 'earnings:%') THEN
      RAISE EXCEPTION 'a withdrawal route cannot change' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.route NOT LIKE 'earnings:%' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('partner-earnings:' || NEW.user_id::text));
  IF NEW.currency <> 'USD' OR NEW.payout_channel IS NULL OR NEW.payout_channel = 'card' OR NEW.destination_sealed IS NULL
     OR NEW.route <> 'earnings:' || NEW.method
     OR NOT EXISTS (SELECT 1 FROM ledger_accounts a WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id AND a.kind = 'wallet') THEN
    RAISE EXCEPTION 'partner earnings leave only from the USD wallet to a payout destination' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.amount_minor > partner_earnings_available(NEW.user_id) THEN
    RAISE EXCEPTION 'partner_earnings_short' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_earnings BEFORE INSERT OR UPDATE OF route ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_earnings_check();

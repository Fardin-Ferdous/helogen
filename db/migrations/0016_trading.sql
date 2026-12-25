-- 0016_trading: Helogen's own web terminal trades (Phase 10 step 6, owner 2026-12-08).
--
-- A position is opened and closed only by @halcyon/trading on the server, at a price from MarketFeed.tradeCheck()
-- (never from the browser). Rules enforced by the database itself:
--  - a position belongs to one active trading account of its owner, in the account's currency;
--  - state machine (CLAUDE.md 12): open -> closed, nothing else; once closed, nothing changes; open fields are fixed;
--  - every open and every close has its own unique idempotency key (CLAUDE.md 3);
--  - a closed position becomes exactly one row in trade_deals (append-only history used by Order history and
--    Performance), with source 'helogen';
--  - real accounts: the result moves through the ledger in the SAME statement (journal kind 'trade_pnl', against the
--    house account 'trading_pnl:<currency>'); demo accounts: the demo balance, never below 0.

-- Ledger: house account that takes the other side of results on real accounts, and its journal kind.
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment', 'investment', 'copy_pnl', 'promo', 'trading_pnl'));
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_kind_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_kind_check
  CHECK (kind IN ('deposit', 'withdrawal_hold', 'withdrawal_release', 'withdrawal_payout', 'transfer', 'adjustment',
                  'copy_start', 'copy_pnl', 'copy_fee', 'copy_stop', 'referral_reward', 'partner_commission', 'trade_pnl'));

-- Closed trades from the web terminal are history like any other deal.
ALTER TABLE trade_deals DROP CONSTRAINT trade_deals_source_check;
ALTER TABLE trade_deals ADD CONSTRAINT trade_deals_source_check CHECK (source IN ('demo_sim', 'trading_server', 'test_server', 'helogen'));

CREATE SEQUENCE position_tickets START WITH 50000001;

CREATE TABLE positions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket              bigint NOT NULL UNIQUE DEFAULT nextval('position_tickets'),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  trading_account_id  uuid NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  account_kind        text NOT NULL CHECK (account_kind IN ('real', 'demo')),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  symbol              text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{3,12}$'),
  side                text NOT NULL CHECK (side IN ('buy', 'sell')),
  volume_centilots    integer NOT NULL CHECK (volume_centilots BETWEEN 1 AND 10000),
  digits              smallint NOT NULL CHECK (digits BETWEEN 0 AND 8),
  contract_size       integer NOT NULL CHECK (contract_size BETWEEN 1 AND 1000000),
  open_price_points   bigint NOT NULL CHECK (open_price_points > 0),
  open_quote_ts       bigint NOT NULL,                       -- time of the price used (ms)
  margin_minor        bigint NOT NULL CHECK (margin_minor >= 0),
  -- Rate from the quote currency to the account currency used for the margin (CLAUDE.md 14), as a decimal string.
  open_rate           text NOT NULL CHECK (open_rate ~ '^\d{1,12}(\.\d{1,12})?$'),
  stop_loss_points    bigint CHECK (stop_loss_points IS NULL OR stop_loss_points > 0),
  take_profit_points  bigint CHECK (take_profit_points IS NULL OR take_profit_points > 0),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at           timestamptz NOT NULL DEFAULT now(),
  open_key            text NOT NULL UNIQUE CHECK (length(open_key) BETWEEN 8 AND 200),
  close_key           text UNIQUE CHECK (close_key IS NULL OR length(close_key) BETWEEN 8 AND 200),
  close_price_points  bigint CHECK (close_price_points IS NULL OR close_price_points > 0),
  close_rate          text CHECK (close_rate IS NULL OR close_rate ~ '^\d{1,12}(\.\d{1,12})?$'),
  close_reason        text CHECK (close_reason IS NULL OR close_reason IN ('client', 'stop_loss', 'take_profit', 'stop_out')),
  profit_minor        bigint CHECK (profit_minor IS NULL OR abs(profit_minor) <= 100000000000),
  closed_at           timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND close_price_points IS NOT NULL AND close_reason IS NOT NULL
                                AND profit_minor IS NOT NULL AND close_key IS NOT NULL AND close_rate IS NOT NULL))
);
CREATE INDEX positions_account_open ON positions (trading_account_id) WHERE status = 'open';
CREATE INDEX positions_user ON positions (user_id, opened_at DESC);
CREATE INDEX positions_open_symbol ON positions (symbol) WHERE status = 'open';

-- The account must be the owner's, active, and in the position's currency.
CREATE FUNCTION position_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT user_id, kind, currency, status INTO a FROM trading_accounts WHERE id = NEW.trading_account_id;
  IF NOT FOUND OR a.user_id <> NEW.user_id OR a.kind <> NEW.account_kind OR a.currency <> NEW.currency OR a.status <> 'active' THEN
    RAISE EXCEPTION 'position must belong to an active account of its owner, in its currency' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'open' THEN
    RAISE EXCEPTION 'a position starts open' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER positions_insert BEFORE INSERT ON positions FOR EACH ROW EXECUTE FUNCTION position_insert_check();

-- State machine: open -> closed only; what was agreed at opening never changes; a closed position never changes.
-- While open only the stop loss and take profit may change.
CREATE FUNCTION position_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed position cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.ticket, NEW.user_id, NEW.trading_account_id, NEW.account_kind, NEW.currency, NEW.symbol, NEW.side, NEW.volume_centilots,
      NEW.digits, NEW.contract_size, NEW.open_price_points, NEW.open_quote_ts, NEW.margin_minor, NEW.open_rate, NEW.opened_at, NEW.open_key)
     IS DISTINCT FROM
     (OLD.id, OLD.ticket, OLD.user_id, OLD.trading_account_id, OLD.account_kind, OLD.currency, OLD.symbol, OLD.side, OLD.volume_centilots,
      OLD.digits, OLD.contract_size, OLD.open_price_points, OLD.open_quote_ts, OLD.margin_minor, OLD.open_rate, OLD.opened_at, OLD.open_key) THEN
    RAISE EXCEPTION 'position opening terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION 'position status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER positions_update BEFORE UPDATE ON positions FOR EACH ROW EXECUTE FUNCTION position_update_check();
CREATE FUNCTION positions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'positions are never deleted' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER positions_no_delete BEFORE DELETE ON positions FOR EACH ROW EXECUTE FUNCTION positions_no_delete();
CREATE TRIGGER positions_no_truncate BEFORE TRUNCATE ON positions FOR EACH STATEMENT EXECUTE FUNCTION positions_no_delete();

-- An account with open trades cannot be archived (its trades would be left without an owner screen).
CREATE FUNCTION account_archive_positions_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'archived' AND OLD.status = 'active' AND EXISTS (SELECT 1 FROM positions p WHERE p.trading_account_id = NEW.id AND p.status = 'open') THEN
    RAISE EXCEPTION 'close the open trades on this account first' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_accounts_archive_positions BEFORE UPDATE OF status ON trading_accounts FOR EACH ROW EXECUTE FUNCTION account_archive_positions_check();
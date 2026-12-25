-- 0034: MetaTrader 4/5 bridge (platform brief, Step 10, 2026-12-09).
-- The Helogen ledger stays the master of every customer's money. An MT4/MT5 account gets a login on the MetaTrader
-- server through a bridge, and the server is told every change: the jobs the accounts module already writes to the
-- outbox (open, leverage, trading password, demo balance, archive, reinstate) and every ledger posting on the account
-- (deposit, transfer, withdrawal, trade result...). bridge_sync is the queue and the record of what was sent.
--  * A balance job is written by a trigger in the same transaction as the posting, so none can be lost.
--  * Jobs for one account run in order; an account's jobs wait until its login exists.
--  * A finished job never changes; the only allowed step back is failed -> pending (staff "Try again", audited).

CREATE TABLE bridge_accounts (
  trading_account_id  uuid PRIMARY KEY REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  platform            text NOT NULL CHECK (platform IN ('mt4', 'mt5')),
  server              text NOT NULL CHECK (length(server) BETWEEN 1 AND 60),
  login               bigint CHECK (login IS NULL OR login BETWEEN 1 AND 9999999999),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
  provider            text CHECK (provider IS NULL OR provider ~ '^[a-z][a-z0-9_-]{1,30}$'),
  created_at          timestamptz NOT NULL DEFAULT now(),
  linked_at           timestamptz,
  CHECK ((status = 'active') = (login IS NOT NULL AND provider IS NOT NULL AND linked_at IS NOT NULL)),
  UNIQUE (platform, server, login)
);

CREATE FUNCTION bridge_account_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.trading_account_id, NEW.platform, NEW.server, NEW.created_at) IS DISTINCT FROM (OLD.trading_account_id, OLD.platform, OLD.server, OLD.created_at)
     OR (OLD.login IS NOT NULL AND NEW.login IS DISTINCT FROM OLD.login) OR (OLD.status = 'active' AND NEW.status <> 'active') THEN
    RAISE EXCEPTION 'a linked MetaTrader login is fixed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bridge_accounts_check BEFORE UPDATE ON bridge_accounts FOR EACH ROW EXECUTE FUNCTION bridge_account_check();
CREATE TRIGGER bridge_accounts_no_delete BEFORE DELETE ON bridge_accounts FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER bridge_accounts_no_truncate BEFORE TRUNCATE ON bridge_accounts FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Every new MT4/MT5 account is bridged; Helogen Terminal accounts are not.
CREATE FUNCTION bridge_account_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.platform IN ('mt4', 'mt5') THEN
    INSERT INTO bridge_accounts (trading_account_id, platform, server) VALUES (NEW.id, NEW.platform, NEW.server);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_accounts_bridge AFTER INSERT ON trading_accounts FOR EACH ROW EXECUTE FUNCTION bridge_account_add();
-- The platform of an account never changes (its login lives on that platform).
CREATE FUNCTION trading_account_platform_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.platform IS DISTINCT FROM OLD.platform THEN RAISE EXCEPTION 'an account''s platform is fixed' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_accounts_platform_fixed BEFORE UPDATE OF platform ON trading_accounts FOR EACH ROW EXECUTE FUNCTION trading_account_platform_fixed();

CREATE TABLE bridge_sync (
  id                  bigserial PRIMARY KEY,
  trading_account_id  uuid NOT NULL REFERENCES bridge_accounts(trading_account_id) ON DELETE RESTRICT,
  kind                text NOT NULL CHECK (kind IN ('account_open', 'leverage', 'trading_password', 'demo_balance', 'archive', 'reinstate', 'balance')),
  -- Where the job came from: an outbox job, a ledger posting, or the opening balance of an account bridged later.
  outbox_id           bigint UNIQUE REFERENCES outbox(id) ON DELETE RESTRICT,
  posting_id          bigint UNIQUE REFERENCES postings(id) ON DELETE RESTRICT,
  amount_minor        bigint CHECK (amount_minor IS NULL OR amount_minor <> 0),
  note                text NOT NULL DEFAULT '' CHECK (length(note) <= 60),
  source_at           timestamptz NOT NULL DEFAULT now(),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  mt_ref              text CHECK (mt_ref IS NULL OR mt_ref ~ '^[A-Za-z0-9._:-]{1,100}$'),
  attempts            integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10000),
  last_error          text CHECK (last_error IS NULL OR length(last_error) <= 200),
  next_try_at         timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  done_at             timestamptz,
  retried_by          uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  CHECK ((kind = 'balance') = (amount_minor IS NOT NULL)),
  CHECK (kind = 'balance' OR outbox_id IS NOT NULL),
  CHECK (posting_id IS NULL OR kind = 'balance'),
  CHECK ((status = 'pending') = (done_at IS NULL)),
  CHECK (status <> 'done' OR mt_ref IS NOT NULL)
);
CREATE INDEX bridge_sync_queue ON bridge_sync (trading_account_id, source_at, id) WHERE status <> 'done';
CREATE INDEX bridge_sync_due ON bridge_sync (next_try_at) WHERE status = 'pending';

CREATE FUNCTION bridge_sync_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.trading_account_id, NEW.kind, NEW.outbox_id, NEW.posting_id, NEW.amount_minor, NEW.note, NEW.source_at, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.trading_account_id, OLD.kind, OLD.outbox_id, OLD.posting_id, OLD.amount_minor, OLD.note, OLD.source_at, OLD.created_at) THEN
    RAISE EXCEPTION 'a bridge job''s terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'done' OR (OLD.status = 'failed' AND (NEW.status <> 'pending' OR NEW.retried_by IS NULL)) THEN
    RAISE EXCEPTION 'a finished bridge job cannot change (a failed one can only be tried again by staff)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bridge_sync_check BEFORE UPDATE ON bridge_sync FOR EACH ROW EXECUTE FUNCTION bridge_sync_check();
CREATE TRIGGER bridge_sync_no_delete BEFORE DELETE ON bridge_sync FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER bridge_sync_no_truncate BEFORE TRUNCATE ON bridge_sync FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- A new job always starts pending, untried.
CREATE FUNCTION bridge_sync_insert_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'pending' OR NEW.attempts <> 0 OR NEW.mt_ref IS NOT NULL OR NEW.retried_by IS NOT NULL THEN
    RAISE EXCEPTION 'a bridge job starts pending' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.posting_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM postings p JOIN ledger_accounts a ON a.id = p.account_id
       WHERE p.id = NEW.posting_id AND a.trading_account_id = NEW.trading_account_id AND p.amount = NEW.amount_minor) THEN
    RAISE EXCEPTION 'a balance job must copy a posting on this account' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bridge_sync_insert BEFORE INSERT ON bridge_sync FOR EACH ROW EXECUTE FUNCTION bridge_sync_insert_check();

-- Every posting on a bridged account becomes a balance job in the same transaction.
CREATE FUNCTION bridge_posting_add() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ta uuid; k text;
BEGIN
  SELECT a.trading_account_id INTO ta FROM ledger_accounts a JOIN bridge_accounts b ON b.trading_account_id = a.trading_account_id
   WHERE a.id = NEW.account_id AND a.kind = 'trading';
  IF ta IS NOT NULL THEN
    SELECT kind INTO k FROM journal_entries WHERE id = NEW.entry_id;
    INSERT INTO bridge_sync (trading_account_id, kind, posting_id, amount_minor, note)
    VALUES (ta, 'balance', NEW.id, NEW.amount, left(coalesce(k, ''), 30) || ' #' || NEW.entry_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER postings_bridge AFTER INSERT ON postings FOR EACH ROW EXECUTE FUNCTION bridge_posting_add();

-- MT4/MT5 accounts that exist today: bridge them, with their current ledger balance as the opening balance job.
-- Their outbox jobs written so far are taken in by the bridge worker in order, like new ones.
INSERT INTO bridge_accounts (trading_account_id, platform, server)
SELECT id, platform, server FROM trading_accounts WHERE platform IN ('mt4', 'mt5');
INSERT INTO bridge_sync (trading_account_id, kind, amount_minor, note)
SELECT a.trading_account_id, 'balance', b.balance, 'opening balance'
FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id JOIN bridge_accounts x ON x.trading_account_id = a.trading_account_id
WHERE a.kind = 'trading' AND b.balance <> 0;

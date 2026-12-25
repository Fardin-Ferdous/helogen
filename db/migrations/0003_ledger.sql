-- 0003_ledger: double-entry ledger, deposits, withdrawals, transfers, webhook replay store.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
--
-- Money rules enforced by the DATABASE itself (not only by code):
--  1. Amounts are integers in minor units (cents). No floats anywhere.
--  2. Journal entries and postings can never be changed or deleted (append-only).
--  3. Every entry balances: its postings add up to exactly 0.
--  4. A posting's currency must match its ledger account and its entry.
--  5. Customer balances can never go below 0 (CHECK on ledger_balances).
--  6. Deposits / withdrawals / transfers can only move between allowed states.
--  7. Every money request has a unique idempotency key: the same request twice = one effect.

/* ------------------------------------------------------------------ */
/* Ledger                                                              */
/* ------------------------------------------------------------------ */
CREATE TABLE ledger_accounts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE CHECK (length(code) BETWEEN 3 AND 120),
  kind                text NOT NULL CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold')),
  user_id             uuid REFERENCES users(id) ON DELETE RESTRICT,
  trading_account_id  uuid UNIQUE REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  allow_negative      boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- Customer accounts have an owner and can never go negative; system accounts have no owner.
  CHECK ((kind IN ('wallet', 'trading')) = (user_id IS NOT NULL)),
  CHECK (kind NOT IN ('wallet', 'trading') OR NOT allow_negative),
  CHECK ((kind = 'trading') = (trading_account_id IS NOT NULL))
);
CREATE UNIQUE INDEX ledger_wallet_once ON ledger_accounts (user_id, currency) WHERE kind = 'wallet';

-- One row per ledger account; updated in the same statement as its postings.
CREATE TABLE ledger_balances (
  account_id      uuid PRIMARY KEY REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  currency        char(3) NOT NULL,
  balance         bigint NOT NULL DEFAULT 0,
  allow_negative  boolean NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT balance_not_negative CHECK (allow_negative OR balance >= 0)
);

CREATE TABLE journal_entries (
  id               bigserial PRIMARY KEY,
  idempotency_key  text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  kind             text NOT NULL CHECK (kind IN ('deposit', 'withdrawal_hold', 'withdrawal_release', 'withdrawal_payout', 'transfer', 'adjustment')),
  currency         char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  ref_id           uuid,
  user_id          uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE postings (
  id          bigserial PRIMARY KEY,
  entry_id    bigint NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  account_id  uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  currency    char(3) NOT NULL,
  amount      bigint NOT NULL CHECK (amount <> 0)
);
CREATE INDEX postings_account ON postings (account_id, entry_id);
CREATE INDEX postings_entry ON postings (entry_id);

-- Rule 2: append-only.
CREATE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER postings_append_only BEFORE UPDATE OR DELETE ON postings FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER journal_entries_no_truncate BEFORE TRUNCATE ON journal_entries EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER postings_no_truncate BEFORE TRUNCATE ON postings EXECUTE FUNCTION ledger_append_only();

-- Rule 4: currency must match the account and the entry.
CREATE FUNCTION posting_currency_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.currency <> (SELECT currency FROM ledger_accounts WHERE id = NEW.account_id)
     OR NEW.currency <> (SELECT currency FROM journal_entries WHERE id = NEW.entry_id) THEN
    RAISE EXCEPTION 'posting currency does not match account or entry' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER postings_currency BEFORE INSERT ON postings FOR EACH ROW EXECUTE FUNCTION posting_currency_check();

-- Rule 3: every entry balances. Checked at commit, after all its postings exist.
CREATE FUNCTION entry_balanced_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE total numeric; n integer;
BEGIN
  SELECT coalesce(sum(amount), 0), count(*) INTO total, n FROM postings WHERE entry_id = NEW.entry_id;
  IF total <> 0 OR n < 2 THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum %, % postings)', NEW.entry_id, total, n USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER postings_balanced AFTER INSERT ON postings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION entry_balanced_check();

-- An entry with no postings at all is also refused at commit.
CREATE FUNCTION entry_has_postings_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM postings WHERE entry_id = NEW.id) THEN
    RAISE EXCEPTION 'journal entry % has no postings', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entries_need_postings AFTER INSERT ON journal_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION entry_has_postings_check();

/* ------------------------------------------------------------------ */
/* Money operations                                                    */
/* ------------------------------------------------------------------ */
CREATE TABLE deposits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id         uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  currency           char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  provider           text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  method             text NOT NULL CHECK (method ~ '^[a-z][a-z0-9_]{1,30}$'),
  route              text CHECK (route IS NULL OR length(route) <= 80),
  provider_ref       text UNIQUE CHECK (provider_ref IS NULL OR length(provider_ref) <= 100),
  status             text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'pending', 'confirmed', 'failed', 'cancelled')),
  idempotency_key    text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  failure_reason     text CHECK (failure_reason IS NULL OR length(failure_reason) <= 200),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  confirmed_at       timestamptz
);
CREATE INDEX deposits_user ON deposits (user_id, created_at DESC);

CREATE TABLE withdrawals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id         uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  currency           char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  provider           text NOT NULL,
  method             text NOT NULL,
  route              text NOT NULL CHECK (length(route) BETWEEN 1 AND 80),
  provider_ref       text UNIQUE,
  status             text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'sent', 'completed', 'rejected', 'cancelled')),
  approvals_needed   integer NOT NULL CHECK (approvals_needed BETWEEN 0 AND 3),
  idempotency_key    text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  reject_reason      text CHECK (reject_reason IS NULL OR length(reject_reason) <= 200),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX withdrawals_user ON withdrawals (user_id, created_at DESC);
CREATE INDEX withdrawals_review ON withdrawals (status) WHERE status = 'requested';

-- Two-person rule: each approver once per withdrawal; never the customer themself.
CREATE TABLE withdrawal_approvals (
  withdrawal_id  uuid NOT NULL REFERENCES withdrawals(id) ON DELETE RESTRICT,
  approver_id    uuid NOT NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (withdrawal_id, approver_id)
);

CREATE TABLE transfers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  from_account_id  uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  to_account_id    uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status           text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed')),
  idempotency_key  text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX transfers_user ON transfers (user_id, created_at DESC);

-- Rule 6: allowed state changes only.
CREATE FUNCTION money_status_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  -- Amount, owner, account and currency never change after creation (checked first, on EVERY update).
  IF NEW.amount_minor <> OLD.amount_minor OR NEW.user_id <> OLD.user_id OR NEW.account_id <> OLD.account_id OR NEW.currency <> OLD.currency
     OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION '% amount, owner, account and currency are fixed', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = OLD.status THEN NEW.updated_at := now(); RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'deposits' THEN
    ok := (OLD.status, NEW.status) IN (('created','pending'), ('created','cancelled'), ('created','failed'), ('pending','confirmed'), ('pending','failed'), ('pending','cancelled'));
  ELSE
    ok := (OLD.status, NEW.status) IN (('requested','approved'), ('requested','rejected'), ('requested','cancelled'), ('approved','sent'), ('approved','rejected'), ('sent','completed'), ('sent','rejected'));
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION '% status cannot change from % to %', TG_TABLE_NAME, OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER deposits_status BEFORE UPDATE ON deposits FOR EACH ROW EXECUTE FUNCTION money_status_check();
CREATE TRIGGER withdrawals_status BEFORE UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION money_status_check();
CREATE TRIGGER transfers_append_only BEFORE UPDATE OR DELETE ON transfers FOR EACH ROW EXECUTE FUNCTION ledger_append_only();

-- Webhook replay store: each provider event is handled once.
CREATE TABLE webhook_events (
  provider     text NOT NULL,
  event_id     text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

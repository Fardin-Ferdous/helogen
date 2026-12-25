-- 0002_accounts: trading accounts (real + demo), their history, and the per-user active-account counter.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
-- Rules: every row has an owner (user_id); every query in code filters by it.
-- Balances of REAL accounts are not stored here: they come from the ledger (Phase 4).

CREATE TABLE trading_accounts (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- Random, not sequential, so numbers cannot be guessed in order.
  number                 text NOT NULL UNIQUE CHECK (number ~ '^[1-9][0-9]{7,9}$'),
  kind                   text NOT NULL CHECK (kind IN ('real', 'demo')),
  type_id                text NOT NULL CHECK (type_id ~ '^[a-z][a-z0-9-]{1,30}$'),
  platform               text NOT NULL CHECK (platform IN ('mt5', 'mt4')),
  currency               char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  leverage               integer NOT NULL CHECK (leverage BETWEEN 1 AND 4000),
  nickname               text NOT NULL DEFAULT '' CHECK (length(nickname) <= 40),
  trading_password_hash  text NOT NULL CHECK (trading_password_hash LIKE 'scrypt$%'),
  status                 text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  demo_balance_minor     bigint CHECK (demo_balance_minor IS NULL OR demo_balance_minor >= 0),
  server                 text NOT NULL CHECK (length(server) BETWEEN 1 AND 60),
  created_at             timestamptz NOT NULL DEFAULT now(),
  archived_at            timestamptz,
  -- Demo accounts always have a demo balance; real accounts never do.
  CHECK ((kind = 'demo') = (demo_balance_minor IS NOT NULL)),
  CHECK ((status = 'archived') = (archived_at IS NOT NULL))
);
CREATE INDEX trading_accounts_user ON trading_accounts (user_id, status);

-- One row per user and kind; the row lock makes the active-account limit race-proof.
CREATE TABLE account_counters (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     text NOT NULL CHECK (kind IN ('real', 'demo')),
  active   integer NOT NULL CHECK (active >= 0),
  PRIMARY KEY (user_id, kind)
);

CREATE TABLE account_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id  uuid NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  action      text NOT NULL CHECK (action IN ('open', 'rename', 'leverage', 'trading_password', 'demo_balance', 'archive', 'reinstate')),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_events_account ON account_events (account_id, at DESC);

-- The outbox now also carries jobs for the trading server (consumed in Phase 12).
ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('email', 'trading'));

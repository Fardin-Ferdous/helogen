-- 0057 (owner, 2026-12-13): equity over time for the Performance page's Equity chart.
-- One row per trading account per UTC day: the latest equity and balance read that day (when the customer has the
-- terminal or the Performance page open, at most once a minute per account; only when every open trade had a fresh
-- price). Display only: nothing here moves money; balances still come only from the ledger.
CREATE TABLE equity_snapshots (
  trading_account_id  uuid NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  day                 date NOT NULL,
  equity_minor        bigint NOT NULL CHECK (abs(equity_minor) <= 100000000000000),
  balance_minor       bigint NOT NULL CHECK (abs(balance_minor) <= 100000000000000),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trading_account_id, day)
);

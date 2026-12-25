-- 0006_insight: closed trades (deals) for the Performance pages.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
-- Rows come from the trading server (Phase 12). In development, scripts/dev-trades.ts adds test trades
-- to DEMO accounts only; the database refuses test trades on real accounts.
-- Money is integer minor units of the account currency. Prices are integer points with `digits` decimals.

CREATE TABLE trade_deals (
  id                  bigserial PRIMARY KEY,
  trading_account_id  uuid NOT NULL REFERENCES trading_accounts(id) ON DELETE RESTRICT,
  ticket              bigint NOT NULL CHECK (ticket > 0),
  symbol              text NOT NULL CHECK (symbol ~ '^[A-Z0-9.]{3,16}$'),
  side                text NOT NULL CHECK (side IN ('buy', 'sell')),
  -- 1 = 0.01 lot; at most 1,000 lots in one deal.
  volume_centilots    integer NOT NULL CHECK (volume_centilots BETWEEN 1 AND 100000),
  digits              smallint NOT NULL CHECK (digits BETWEEN 0 AND 8),
  open_price_points   bigint NOT NULL CHECK (open_price_points > 0),
  close_price_points  bigint NOT NULL CHECK (close_price_points > 0),
  opened_at           timestamptz NOT NULL,
  closed_at           timestamptz NOT NULL,
  -- Limits keep every sum far inside bigint, even for 100 million deals.
  profit_minor        bigint NOT NULL CHECK (abs(profit_minor) <= 100000000000),
  commission_minor    bigint NOT NULL DEFAULT 0 CHECK (commission_minor BETWEEN -100000000000 AND 0),
  swap_minor          bigint NOT NULL DEFAULT 0 CHECK (abs(swap_minor) <= 100000000000),
  -- Overnight fee the customer did NOT pay because the account is swap-free (shown under Benefits).
  swap_saved_minor    bigint NOT NULL DEFAULT 0 CHECK (swap_saved_minor BETWEEN 0 AND 100000000000),
  currency            char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source              text NOT NULL CHECK (source IN ('demo_sim', 'trading_server')),
  recorded_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trading_account_id, ticket),
  CHECK (closed_at >= opened_at)
);
CREATE INDEX trade_deals_account_closed ON trade_deals (trading_account_id, closed_at DESC, id DESC);

-- A deal must match its account's currency, and test trades may only go on demo accounts.
CREATE FUNCTION trade_deal_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT kind, currency INTO a FROM trading_accounts WHERE id = NEW.trading_account_id;
  IF a.currency <> NEW.currency THEN
    RAISE EXCEPTION 'deal currency must match the account currency' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.source = 'demo_sim' AND a.kind <> 'demo' THEN
    RAISE EXCEPTION 'test trades are only allowed on demo accounts' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trade_deal_check BEFORE INSERT ON trade_deals FOR EACH ROW EXECUTE FUNCTION trade_deal_check();

-- Closed trades are history: never edited or deleted.
CREATE FUNCTION trade_deals_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'closed trades are append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER trade_deals_append_only BEFORE UPDATE OR DELETE ON trade_deals FOR EACH ROW EXECUTE FUNCTION trade_deals_append_only();
CREATE TRIGGER trade_deals_no_truncate BEFORE TRUNCATE ON trade_deals FOR EACH STATEMENT EXECUTE FUNCTION trade_deals_append_only();

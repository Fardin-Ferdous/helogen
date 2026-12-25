-- Phase 10 step 7: MetaMask deposits (stablecoins on EVM networks, testnets first).
-- One row per crypto checkout. The customer sends the token to the company's public address from MetaMask and
-- the server checks the transfer on the chain itself (JSON-RPC receipt), never trusting the browser.
-- Each checkout asks for a unique amount (the deposit plus a few millionths of a coin), so one transfer on the
-- chain can only match one checkout; a transaction hash can be used once on each network.

CREATE TABLE onchain_payments (
  ref             text PRIMARY KEY CHECK (ref ~ '^oc_[0-9a-f]{24}$'),
  deposit_id      uuid NOT NULL UNIQUE REFERENCES deposits(id) ON DELETE RESTRICT,
  method          text NOT NULL CHECK (method ~ '^[a-z][a-z0-9_]{1,30}$'),
  chain_id        bigint NOT NULL CHECK (chain_id > 0),
  token_contract  text NOT NULL CHECK (token_contract ~ '^0x[0-9a-f]{40}$'),
  to_address      text NOT NULL CHECK (to_address ~ '^0x[0-9a-f]{40}$'),
  amount_units    numeric(78, 0) NOT NULL CHECK (amount_units > 0),
  start_block     bigint NOT NULL CHECK (start_block >= 0),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirming', 'succeeded', 'failed', 'expired')),
  tx_hash         text CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[0-9a-f]{64}$'),
  from_address    text CHECK (from_address IS NULL OR from_address ~ '^0x[0-9a-f]{40}$'),
  block_number    bigint,
  failure_reason  text CHECK (failure_reason IS NULL OR length(failure_reason) <= 200),
  expires_at      timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'pending' OR status = 'expired' OR tx_hash IS NOT NULL),
  CHECK (status <> 'succeeded' OR (from_address IS NOT NULL AND block_number IS NOT NULL))
);
-- One transaction pays one checkout.
CREATE UNIQUE INDEX onchain_payments_tx ON onchain_payments (chain_id, tx_hash) WHERE tx_hash IS NOT NULL;
-- No two open checkouts wait for the same amount of the same token on the same network.
CREATE UNIQUE INDEX onchain_payments_open_amount ON onchain_payments (chain_id, token_contract, amount_units) WHERE status IN ('pending', 'confirming');

CREATE FUNCTION onchain_payment_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.ref, NEW.deposit_id, NEW.method, NEW.chain_id, NEW.token_contract, NEW.to_address, NEW.amount_units, NEW.start_block, NEW.expires_at, NEW.created_at)
     IS DISTINCT FROM (OLD.ref, OLD.deposit_id, OLD.method, OLD.chain_id, OLD.token_contract, OLD.to_address, OLD.amount_units, OLD.start_block, OLD.expires_at, OLD.created_at) THEN
    RAISE EXCEPTION 'crypto checkout terms are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.tx_hash IS NOT NULL AND NEW.tx_hash IS DISTINCT FROM OLD.tx_hash THEN
    RAISE EXCEPTION 'crypto checkout transaction is fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (('pending', 'confirming'), ('pending', 'expired'), ('confirming', 'succeeded'), ('confirming', 'failed')) THEN
    RAISE EXCEPTION 'crypto checkout status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER onchain_payments_update BEFORE UPDATE ON onchain_payments FOR EACH ROW EXECUTE FUNCTION onchain_payment_check();
CREATE FUNCTION onchain_payments_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'crypto checkouts are never deleted' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER onchain_payments_no_delete BEFORE DELETE ON onchain_payments FOR EACH ROW EXECUTE FUNCTION onchain_payments_no_delete();
CREATE TRIGGER onchain_payments_no_truncate BEFORE TRUNCATE ON onchain_payments FOR EACH STATEMENT EXECUTE FUNCTION onchain_payments_no_delete();

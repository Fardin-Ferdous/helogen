-- 0025: account types move from code into the database (platform brief, Step 1, 2026-12-08).
--  * account_types: spread, commission per lot, minimum deposit, leverage and stop levels per type. Seeded with the exact
--    values that were in packages/accounts/src/types.ts, so nothing changes for existing clients.
--  * trading_settings: a new two-person request kind for every trading / pricing setting (this step and the next ones).
--    A settings row may only be written while an executed request with the SAME values is being carried out. The check is
--    generic (settings_change_check) so later settings tables reuse it.
--  * settings_history: every change to a settings table, written by the database itself (old row, new row, request).
--  * approval payloads may be up to 16000 characters (a pricing group can hold many symbols).

ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_check
  CHECK (kind IN ('balance_adjustment', 'data_export', 'kill_switch', 'role_change', 'payment_settings', 'trading_settings'));
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_payload_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_payload_check CHECK (length(payload::text) <= 16000);

CREATE TABLE account_types (
  id                        text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{1,30}$'),
  name                      text NOT NULL CHECK (length(name) BETWEEN 2 AND 40),
  summary                   text NOT NULL CHECK (length(summary) BETWEEN 2 AND 140),
  best_for                  text NOT NULL CHECK (length(best_for) BETWEEN 2 AND 60),
  grp                       text NOT NULL CHECK (grp IN ('standard', 'professional')),
  recommended               boolean NOT NULL DEFAULT false,
  spread_from_pips          text NOT NULL CHECK (spread_from_pips ~ '^\d{1,3}(\.\d{1,2})?$'),
  spread_percent            integer NOT NULL CHECK (spread_percent BETWEEN 0 AND 500),
  commission_per_lot_minor  integer NOT NULL CHECK (commission_per_lot_minor BETWEEN 0 AND 100000),
  commission_from           boolean NOT NULL DEFAULT false,
  min_deposit_minor         bigint NOT NULL CHECK (min_deposit_minor BETWEEN 0 AND 100000000),
  leverage_options          integer[] NOT NULL CHECK (cardinality(leverage_options) BETWEEN 1 AND 20),
  max_leverage              integer NOT NULL CHECK (max_leverage BETWEEN 1 AND 3000),
  margin_call_percent       integer NOT NULL CHECK (margin_call_percent BETWEEN 1 AND 1000),
  stop_out_percent          integer NOT NULL CHECK (stop_out_percent BETWEEN 0 AND 1000),
  platforms                 text[] NOT NULL CHECK (cardinality(platforms) BETWEEN 1 AND 3 AND platforms <@ ARRAY['helogen', 'mt5', 'mt4']),
  currencies                text[] NOT NULL CHECK (cardinality(currencies) BETWEEN 1 AND 10 AND array_to_string(currencies, ',') ~ '^[A-Z]{3}(,[A-Z]{3})*$'),
  cent                      boolean NOT NULL DEFAULT false,
  kinds                     text[] CHECK (kinds IS NULL OR (cardinality(kinds) BETWEEN 1 AND 2 AND kinds <@ ARRAY['real', 'demo'])),
  enabled                   boolean NOT NULL DEFAULT true,
  sort_order                integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 1000),
  request_id                uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (stop_out_percent < margin_call_percent),
  CHECK (1 <= ALL (leverage_options) AND max_leverage >= ALL (leverage_options)),
  CHECK (commission_per_lot_minor = 0 OR NOT ('JPY' = ANY (currencies)))
);

-- Today's values, exactly as they were in code.
INSERT INTO account_types (id, name, summary, best_for, grp, recommended, spread_from_pips, spread_percent, commission_per_lot_minor, commission_from,
                           min_deposit_minor, leverage_options, max_leverage, margin_call_percent, stop_out_percent, platforms, currencies, cent, kinds, sort_order) VALUES
  ('standard', 'Standard', 'Low minimum deposit with no commission. Made for all traders.', 'Most traders', 'standard', true, '0.2', 100, 0, false,
   1000, '{2,20,50,100,200,400,500,600,800,1000,2000}', 2000, 60, 0, '{helogen,mt5,mt4}', '{USD,EUR,GBP,AED,INR,JPY}', false, NULL, 10),
  ('cent', 'Standard Cent', 'Smaller lots, lower risk. Great for practicing.', 'New traders', 'standard', false, '0.3', 130, 0, false,
   1000, '{2,20,50,100,200,400,500,600,800,1000,2000}', 2000, 60, 0, '{helogen,mt5,mt4}', '{USD}', true, '{real}', 20),
  ('pro', 'Pro', 'Instant or market execution with tighter spreads and no commission.', 'Experienced traders', 'professional', false, '0.1', 60, 0, false,
   20000, '{2,20,50,100,200,400,500,600,800,1000,2000}', 2000, 30, 0, '{helogen,mt5,mt4}', '{USD,EUR,GBP,AED,INR,JPY}', false, NULL, 30),
  ('raw', 'Raw spread', 'Direct market pricing with fixed commission. Designed for experienced traders.', 'Scalpers and algorithms', 'professional', false, '0', 15, 350, false,
   20000, '{2,20,50,100,200,400,500,600,800,1000,2000}', 2000, 30, 0, '{helogen,mt5,mt4}', '{USD,EUR,GBP}', false, NULL, 40),
  ('zero', 'Zero', 'Spreads from 0 pips on top instruments.', 'News and short-term trading', 'professional', false, '0', 0, 5, true,
   20000, '{2,20,50,100,200,400,500,600,800,1000,2000}', 2000, 30, 0, '{helogen,mt5,mt4}', '{USD,EUR,GBP}', false, NULL, 50);

-- Every settings change, kept for ever (who approved it is on the request and in the audit log).
CREATE TABLE settings_history (
  id          bigserial PRIMARY KEY,
  section     text NOT NULL CHECK (section ~ '^[a-z_]{2,40}$'),
  key         text NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  old_row     jsonb,
  new_row     jsonb NOT NULL,
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settings_history_key ON settings_history (section, key, at DESC);
CREATE TRIGGER settings_history_append_only BEFORE UPDATE OR DELETE ON settings_history FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER settings_history_no_truncate BEFORE TRUNCATE ON settings_history FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Generic guard for settings tables. TG_ARGV[0] = section name in the request payload.
-- The payload holds the full rows to write ({"section": ..., "rows": [{...}, ...]}). The new row must equal one of them
-- (both sides go through the table's own row type, so number and array formats cannot differ). The request must be
-- executed with no outcome written yet, so an old request cannot be replayed, and a row cannot reuse its own request.
CREATE FUNCTION settings_change_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  req approval_requests%ROWTYPE;
  skip text[] := ARRAY['request_id', 'updated_at'];
  ok boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.request_id IS NOT DISTINCT FROM OLD.request_id THEN
    RAISE EXCEPTION 'settings changes need a new two-person request';
  END IF;
  SELECT * INTO req FROM approval_requests WHERE id = NEW.request_id;
  IF NOT FOUND OR req.kind <> 'trading_settings' OR req.status <> 'executed' OR req.result IS NOT NULL
     OR req.payload ->> 'section' IS DISTINCT FROM TG_ARGV[0] OR jsonb_typeof(req.payload -> 'rows') <> 'array' THEN
    RAISE EXCEPTION 'settings changes need an executed two-person request';
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM jsonb_array_elements($1) e WHERE (to_jsonb(jsonb_populate_record(NULL::%I, e)) - $2) = (to_jsonb($3) - $2))', TG_TABLE_NAME)
    INTO ok USING req.payload -> 'rows', skip, NEW;
  IF NOT ok THEN
    RAISE EXCEPTION 'the change does not match the approved request';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- TG_ARGV[0] = section, TG_ARGV[1] = key column.
CREATE FUNCTION settings_history_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO settings_history (section, key, old_row, new_row, request_id)
  VALUES (TG_ARGV[0], to_jsonb(NEW) ->> TG_ARGV[1], CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END, to_jsonb(NEW), NEW.request_id);
  RETURN NULL;
END $$;

CREATE TRIGGER account_types_check BEFORE INSERT OR UPDATE ON account_types FOR EACH ROW EXECUTE FUNCTION settings_change_check('account_types');
CREATE TRIGGER account_types_history AFTER INSERT OR UPDATE ON account_types FOR EACH ROW EXECUTE FUNCTION settings_history_add('account_types', 'id');
-- Types are switched off, never deleted: existing accounts keep their type.
CREATE TRIGGER account_types_no_delete BEFORE DELETE ON account_types FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER account_types_no_truncate BEFORE TRUNCATE ON account_types FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- Every trading account must name a type that exists.
ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_type_fk FOREIGN KEY (type_id) REFERENCES account_types(id) ON DELETE RESTRICT;

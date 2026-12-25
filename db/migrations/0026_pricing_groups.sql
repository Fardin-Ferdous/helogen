-- 0026: pricing groups and per-client pricing (platform brief, Step 2, 2026-12-08).
--  * pricing_groups: a named set of per-symbol terms (spread % of the market spread, commission per lot per side).
--    rules is a list: [{"symbol": "EURUSD" | "*", "spread_percent": 0..500 | null, "commission_per_lot_minor": 0..100000 | null}].
--    "*" is the group's default for symbols without their own rule. null = take the next level.
--  * client_pricing: one row per customer: their group and/or their own spread % and commission (for all symbols).
--  * Priority for a trade: client's own value > group rule for the symbol > group "*" rule > account type.
--  * positions.commission_minor: the round-turn commission fixed when the trade opens, so a later price change never
--    changes the cost of a trade that is already open (NULL for trades opened before this migration).
-- Both tables change only through an executed two-person trading_settings request (settings_change_check from 0025).

CREATE TABLE pricing_groups (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9-]{1,30}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  rules       jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'array' AND jsonb_array_length(rules) BETWEEN 1 AND 150 AND length(rules::text) <= 12000),
  enabled     boolean NOT NULL DEFAULT true,
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Every rule must be well formed (the app checks too; this stops a bad row from any other path).
CREATE FUNCTION pricing_rules_ok(r jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(r) e
    WHERE jsonb_typeof(e) <> 'object'
       OR NOT (e ->> 'symbol' ~ '^([A-Z0-9]{3,12}|\*)$')
       OR (e ? 'spread_percent' AND jsonb_typeof(e -> 'spread_percent') <> 'null'
           AND NOT (jsonb_typeof(e -> 'spread_percent') = 'number' AND (e ->> 'spread_percent') ~ '^\d{1,3}$' AND (e ->> 'spread_percent')::int <= 500))
       OR (e ? 'commission_per_lot_minor' AND jsonb_typeof(e -> 'commission_per_lot_minor') <> 'null'
           AND NOT (jsonb_typeof(e -> 'commission_per_lot_minor') = 'number' AND (e ->> 'commission_per_lot_minor') ~ '^\d{1,6}$'
                    AND (e ->> 'commission_per_lot_minor')::int <= 100000))
       OR (SELECT count(*) FROM jsonb_object_keys(e) k WHERE k NOT IN ('symbol', 'spread_percent', 'commission_per_lot_minor')) > 0)
  AND (SELECT count(*) FROM jsonb_array_elements(r) e) = (SELECT count(DISTINCT e ->> 'symbol') FROM jsonb_array_elements(r) e)
$$;
ALTER TABLE pricing_groups ADD CONSTRAINT pricing_groups_rules_ok CHECK (pricing_rules_ok(rules));

CREATE TABLE client_pricing (
  user_id                   uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  group_code                text REFERENCES pricing_groups(code) ON DELETE RESTRICT,
  spread_percent            integer CHECK (spread_percent IS NULL OR spread_percent BETWEEN 0 AND 500),
  commission_per_lot_minor  integer CHECK (commission_per_lot_minor IS NULL OR commission_per_lot_minor BETWEEN 0 AND 100000),
  note                      text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  request_id                uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_pricing_group ON client_pricing (group_code) WHERE group_code IS NOT NULL;

CREATE TRIGGER pricing_groups_check BEFORE INSERT OR UPDATE ON pricing_groups FOR EACH ROW EXECUTE FUNCTION settings_change_check('pricing_groups');
CREATE TRIGGER pricing_groups_history AFTER INSERT OR UPDATE ON pricing_groups FOR EACH ROW EXECUTE FUNCTION settings_history_add('pricing_groups', 'code');
CREATE TRIGGER pricing_groups_no_delete BEFORE DELETE ON pricing_groups FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER pricing_groups_no_truncate BEFORE TRUNCATE ON pricing_groups FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER client_pricing_check BEFORE INSERT OR UPDATE ON client_pricing FOR EACH ROW EXECUTE FUNCTION settings_change_check('client_pricing');
CREATE TRIGGER client_pricing_history AFTER INSERT OR UPDATE ON client_pricing FOR EACH ROW EXECUTE FUNCTION settings_history_add('client_pricing', 'user_id');
CREATE TRIGGER client_pricing_no_delete BEFORE DELETE ON client_pricing FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER client_pricing_no_truncate BEFORE TRUNCATE ON client_pricing FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

ALTER TABLE positions ADD COLUMN commission_minor bigint CHECK (commission_minor IS NULL OR commission_minor BETWEEN 0 AND 100000000000);

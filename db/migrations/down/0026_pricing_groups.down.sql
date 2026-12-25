-- Undo 0026. Refuses when a trade already carries a fixed commission: dropping it would change what that trade costs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM positions WHERE commission_minor IS NOT NULL) THEN
    RAISE EXCEPTION 'trades with a fixed commission exist, so 0026 cannot be rolled back';
  END IF;
END $$;
ALTER TABLE positions DROP COLUMN commission_minor;
DROP TABLE client_pricing;
DROP TABLE pricing_groups;
DROP FUNCTION pricing_rules_ok(jsonb);

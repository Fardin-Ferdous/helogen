-- Undo 0029. Refuses once a trade has been charged swap: dropping it would change what that trade is worth.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM positions WHERE swap_minor <> 0) THEN
    RAISE EXCEPTION 'trades with swap exist, so 0029 cannot be rolled back';
  END IF;
END $$;
DROP TABLE position_swaps;
DROP TABLE swap_rollovers;
ALTER TABLE positions DROP COLUMN swap_minor;
DROP TABLE swap_free;
DROP TABLE symbol_swaps;

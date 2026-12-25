-- Undo 0030. Refuses once income was booked: the rows explain past results and must not be lost.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM broker_income) THEN
    RAISE EXCEPTION 'broker income was booked, so 0030 cannot be rolled back';
  END IF;
END $$;
DROP TABLE broker_income;
ALTER TABLE positions DROP COLUMN spread_close_minor;
ALTER TABLE positions DROP COLUMN spread_open_minor;

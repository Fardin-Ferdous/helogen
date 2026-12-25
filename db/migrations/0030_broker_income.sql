-- 0030: broker income (platform brief, Step 6, 2026-12-09).
--  * positions.spread_open_minor / spread_close_minor: what the customer paid in spread on each side, against the mid of
--    the market quote at that moment, in account minor units (fixed when the side happens).
--  * broker_income: one row per closed REAL trade and kind (spread, commission, swap), written in the same statement
--    that closes the trade and moves its result through the ledger. Append-only. Positive = income for the house.
--    It explains the house's trading result; the ledger stays the money record.

ALTER TABLE positions ADD COLUMN spread_open_minor bigint CHECK (abs(spread_open_minor) <= 100000000000);
ALTER TABLE positions ADD COLUMN spread_close_minor bigint CHECK (abs(spread_close_minor) <= 100000000000);

CREATE TABLE broker_income (
  position_id   uuid NOT NULL REFERENCES positions(id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('spread', 'commission', 'swap')),
  currency      char(3) NOT NULL,
  amount_minor  bigint NOT NULL CHECK (amount_minor <> 0 AND abs(amount_minor) <= 100000000000),
  booked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (position_id, kind)
);
CREATE INDEX broker_income_booked ON broker_income (booked_at);
CREATE TRIGGER broker_income_append_only BEFORE UPDATE OR DELETE ON broker_income FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER broker_income_no_truncate BEFORE TRUNCATE ON broker_income FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

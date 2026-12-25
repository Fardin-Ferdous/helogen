-- Undo 0033. Refuses once anything went to the A book: those trades and LP orders must keep their record.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM positions WHERE book = 'a') OR EXISTS (SELECT 1 FROM lp_orders) OR EXISTS (SELECT 1 FROM routing_rules WHERE request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A-book routing was used, so 0033 cannot be rolled back';
  END IF;
END $$;
DROP TABLE lp_orders;
DROP FUNCTION lp_order_insert_check();
DROP FUNCTION lp_order_check();
DROP INDEX positions_open_symbol;
CREATE INDEX positions_open_symbol ON positions (symbol) WHERE status = 'open';
DROP TRIGGER positions_book_fixed ON positions;
DROP FUNCTION position_book_fixed();
ALTER TABLE positions DROP CONSTRAINT positions_demo_b_book;
ALTER TABLE positions DROP COLUMN book;
DROP TABLE routing_rules;

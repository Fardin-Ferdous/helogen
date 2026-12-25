-- 0015_ledger_concurrency: the ledger keeps working when many customers move money at the same moment.
-- Money rules do not change; only WHERE the database has to look while it checks them. Five parts:
--
-- 1. Each customer gets their own withdrawal hold account per currency.
-- Why: every withdrawal used to write the one shared `hold:<currency>` balance row. Under SERIALIZABLE, withdrawals of
-- different customers then fought over that single row; the Phase 4 stress test (10,000 operations, 64 at once) gave
-- up after one withdrawal lost 12 races in a row. Money stayed correct, but customers would see "try again".
-- Now a withdrawal holds the money in `hold:<currency>:<user id>` (a system account: no owner, never negative), and the
-- withdrawal row remembers which hold account it used, so release and payout always take the money back from the same
-- place. Withdrawals made before this migration keep using the old shared account.

ALTER TABLE withdrawals ADD COLUMN hold_account_id uuid REFERENCES ledger_accounts(id) ON DELETE RESTRICT;

-- Every existing withdrawal was held in the shared account of its currency.
UPDATE withdrawals w SET hold_account_id = la.id FROM ledger_accounts la WHERE la.code = 'hold:' || w.currency;

ALTER TABLE withdrawals ALTER COLUMN hold_account_id SET NOT NULL;
CREATE INDEX withdrawals_hold ON withdrawals (hold_account_id) WHERE status IN ('requested', 'approved', 'sent');

-- The hold account is fixed once the withdrawal exists (like its amount and currency), and must be a hold account.
CREATE FUNCTION withdrawal_hold_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.hold_account_id IS DISTINCT FROM OLD.hold_account_id THEN
      RAISE EXCEPTION 'withdrawals hold account is fixed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM ledger_accounts WHERE id = NEW.hold_account_id AND kind = 'withdrawal_hold' AND currency = NEW.currency) THEN
    RAISE EXCEPTION 'withdrawals hold account must be a hold account in the same currency' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawals_hold BEFORE INSERT OR UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawal_hold_check();

-- 2. Balance rows keep half of each page free, so a balance update stays on its page ("HOT" update) and never writes a
--    new index entry. Index writes on the small balance index were a second shared hot spot under SERIALIZABLE.
ALTER TABLE ledger_balances SET (fillfactor = 50);

-- 3. New journal entries get random ids instead of 1, 2, 3, ... With counting ids every new entry (and every check of
--    a new entry) touched the same last index page, which SERIALIZABLE treats as everyone reading what everyone
--    writes. Ids are only identifiers: nothing orders by them (history orders by time).
CREATE FUNCTION ledger_random_id() RETURNS bigint LANGUAGE sql VOLATILE AS $$
  SELECT (('x' || replace(left(gen_random_uuid()::text, 18), '-', ''))::bit(64)::bigint) & 9223372036854775807
$$;
ALTER TABLE journal_entries ALTER COLUMN id SET DEFAULT ledger_random_id();

-- 4. The three integrity checks of 0003 run once per statement on the rows that statement inserted (transition
--    tables), instead of once per row looking the entry up again. Same rules, same messages:
--    - a posting's currency matches its ledger account and its journal entry;
--    - the postings each statement adds to an entry add up to exactly 0, and there are at least two
--      (so every entry stays balanced: no statement can make it unbalanced);
--    - a journal entry is refused when the statement that created it gave it no postings.
--    All money statements write the entry and its postings in ONE statement (packages/money/src/repo.ts).
DROP TRIGGER postings_currency ON postings;
DROP TRIGGER postings_balanced ON postings;
DROP TRIGGER journal_entries_need_postings ON journal_entries;

CREATE FUNCTION postings_statement_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad record;
BEGIN
  IF EXISTS (SELECT 1 FROM new_postings np JOIN ledger_accounts a ON a.id = np.account_id WHERE a.currency <> np.currency)
     OR EXISTS (SELECT 1 FROM new_postings np JOIN journal_entries e ON e.id = np.entry_id WHERE e.currency <> np.currency) THEN
    RAISE EXCEPTION 'posting currency does not match account or entry' USING ERRCODE = 'check_violation';
  END IF;
  SELECT entry_id, sum(amount) AS total, count(*) AS n INTO bad FROM new_postings GROUP BY entry_id HAVING sum(amount) <> 0 OR count(*) < 2 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum %, % postings)', bad.entry_id, bad.total, bad.n USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER postings_checks AFTER INSERT ON postings REFERENCING NEW TABLE AS new_postings
  FOR EACH STATEMENT EXECUTE FUNCTION postings_statement_check();

CREATE FUNCTION journal_entries_statement_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad bigint;
BEGIN
  SELECT ne.id INTO bad FROM new_entries ne WHERE NOT EXISTS (SELECT 1 FROM postings p WHERE p.entry_id = ne.id) LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'journal entry % has no postings', bad USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER journal_entries_checks AFTER INSERT ON journal_entries REFERENCING NEW TABLE AS new_entries
  FOR EACH STATEMENT EXECUTE FUNCTION journal_entries_statement_check();

-- 5. Under SERIALIZABLE a full table scan "reads" the whole table, so it clashes with every other write to it.
--    While tables are small (a new broker, tests) the planner prefers full scans. PostgreSQL's advice for
--    SERIALIZABLE is to steer it to index scans; every ledger lookup has an index. New connections pick this up.
DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET enable_seqscan = off', current_database()); END $$;
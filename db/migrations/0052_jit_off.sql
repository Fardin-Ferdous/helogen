-- JIT compiling off for this database (final audit, 2026-12-13).
-- Migration 0015 turned sequential scans off (PostgreSQL's advice for SERIALIZABLE), so the planner prices any full
-- scan that is still needed at 10^10. That crossed jit_above_cost, and PostgreSQL then spent 2 to 4 seconds compiling
-- plain report queries before running them: the IB report took 4.4 s with JIT and 6 ms without, and under load it hit
-- the 5 s statement timeout (a 500 on the staff page). Short OLTP queries never gain from JIT. Nothing else changes:
-- no table, no data. New connections pick this up.
DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET jit = off', current_database()); END $$;

-- Undo 0052: JIT back to the server default (a database setting only; no table or data).
DO $$ BEGIN EXECUTE format('ALTER DATABASE %I RESET jit', current_database()); END $$;

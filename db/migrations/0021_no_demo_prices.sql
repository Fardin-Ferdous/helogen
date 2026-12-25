-- 0021: real prices only (owner, 2026-12-08: no demo or test anywhere). The random-walk "demo" price source is gone,
-- so the symbols that used it (GBPUSD, USDJPY, USOIL) are switched off until a forex price provider is added.
UPDATE market_symbols SET enabled = false, updated_at = now() WHERE provider = 'demo';

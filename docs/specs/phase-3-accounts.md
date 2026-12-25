# Spec: Account types, open-account wizard, account actions, demo trading

Built in Phase 3 (2026-12-07). Code: `packages/accounts`, `apps/client-app/app/(app)/accounts`, `apps/client-app/app/api/prices`. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Account types loaded from config (spreads, commission, min deposit, leverage, margin call/stop out)
- [x] Open account: real/demo, platform, currency, leverage, nickname, trading password (different from login password)
- [x] Actions: change leverage (re-auth), change trading password (re-auth), rename, archive/reinstate, demo set balance
- [x] Every action checks the account belongs to the session user
- [x] Demo price feed with staleness flag; circuit breaker; read-only banner when feed is down (no trading buttons exist yet; the web terminal arrives with the trading server in Phase 12)

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass.

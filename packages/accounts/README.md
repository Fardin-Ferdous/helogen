# @helogen/accounts

Trading accounts (real + demo) and the demo price feed. Server-side only. Not tied to Next.js.

| File | What it does |
| --- | --- |
| `src/types.ts` | Account types from config (Standard, Standard Cent, Pro, Raw Spread, Zero): spreads, commission, minimum deposit, leverage list, margin call / stop out, platforms, currencies; limits |
| `src/service.ts` | Open account, rename, change leverage, change trading password, set demo balance, archive, reinstate, history |
| `src/repo.ts` | Storage: `PgAccountsRepo` (PostgreSQL) and `MemoryAccountsRepo` (tests). Every query filters by the owner |
| `src/feed.ts` | Demo prices, stale flag, circuit breaker with timeout |

## Safety rules it enforces

- Every read and write includes the owner's user id. Someone else's account and a missing one give the same "not found".
- Leverage and trading-password changes need a fresh "confirm it is you" (5 minutes).
- Trading password: 8–15 characters, upper + lower case + a number, different from the sign-in password. Stored only as a hash; sent to the trading server sealed (AES-GCM, bound to the account) through the outbox.
- 20 active accounts per kind (race-proof: a locked counter row), 100 in total per kind, 20 heavy actions per 15 minutes per user.
- Account numbers are random (real 1xxxxxxx–4xxxxxxx, demo 5xxxxxxx–9xxxxxxx), never sequential.
- Prices are integers inside and decimal strings outside. Nonsense prices are dropped. After 5 seconds without fresh prices the feed is "stale"; with none it is "down". After 3 failures the breaker stops calling the source for 10 seconds.
- Database statements refused in SERIALIZABLE mode because of a race are retried safely (`withRetry` in `@helogen/identity`).

## Tests

```bash
npm test -w @helogen/accounts                                   # memory
PG_TEST_URL=postgres://... npm test -w @helogen/accounts        # also PostgreSQL
```

Outage testing in development: start the site with `DEMO_FEED_MODE=down` (or `slow`, `frozen`) to see the banners.

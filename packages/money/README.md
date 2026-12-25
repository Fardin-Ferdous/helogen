# @helogen/money

Ledger, deposits, withdrawals, transfers and history (Phase 4). PostgreSQL only: money is never kept in memory.

| File | What it does |
| --- | --- |
| `src/repo.ts` | `LedgerRepo`: the only code that writes ledger tables. Every money change is **one SQL statement** (state change + journal entry + postings + balance update together), so it either all happens or none of it does |
| `src/service.ts` | `MoneyService`: the rules. Amounts as text → exact minor units (`parseAmount`, no floats); deposits, webhooks, withdrawals, approvals, transfers, history, CSV, reconciliation |
| `src/psp.ts` | Payment provider interface, webhook signing/verification (HMAC-SHA256 over `timestamp.body`, 5-minute window, constant-time compare), and `DemoPsp` (test card / bank / USDT; never in production) |
| `test/money.test.ts` | 18 tests on real PostgreSQL: database rules, deposits, forged/old/tampered/lying webhooks, every withdrawal rule, approvals, races, transfers, history/CSV, reconciliation |
| `test/stress.test.ts` | `STRESS_OPS` (default 10,000) mixed operations at once from 50 customers: no negative balance, ledger clean, money conserved |

## Safety rules and where they live

| Rule | Enforced by |
| --- | --- |
| Entries can never be edited or deleted | Database triggers (append-only, no truncate) |
| Every entry balances to zero, one currency | Deferred constraint trigger + currency trigger |
| Customer balance never below zero | `CHECK (allow_negative OR balance >= 0)` |
| Amount, owner, currency of a payment never change; status only moves forward | `money_status_check` trigger (fixed fields checked on every update) |
| Same request twice = done once | Unique idempotency key per user (`dep:`, `wd:`, `tr:`) |
| Webhook replay | `webhook_events` store, recorded after the event is applied |
| Card withdrawals ≤ what came in by card | Checked inside the withdrawal statement (race-proof) |
| Above the limit: two different staff approvals; never the customer | `withdrawal_approvals` + service |
| Archived trading accounts take no money | Checked inside each statement |

Tests need PostgreSQL: `PG_TEST_URL=postgres://...` or `PG_TEST=socketdir:port:user`. Without it they are skipped (the Phase 4 gate fails instead).

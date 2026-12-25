# db

Database changes, applied in order by `npm run db:migrate` (reads `DATABASE_URL` from `.env`).

- File names: `NNNN_short_name.sql`. Each runs once, inside one transaction.
- Never edit a file after it has been applied; the runner refuses changed files. Add a new file instead.
- Secrets are never stored as plain text: tokens and codes as SHA-256 (`*_hash`), authenticator seeds encrypted (`*_sealed`). The Phase 2 gate checks this.

| File | Adds |
| --- | --- |
| `migrations/0001_identity.sql` | users, sessions, one-time links/codes, authenticator app, recovery codes, passkeys, known devices, sign-in history, email outbox |
| `migrations/0002_accounts.sql` | trading_accounts, account_counters (race-proof limit), account_events (history); outbox now also takes trading-server jobs |
| `migrations/0003_ledger.sql` | Double-entry ledger (accounts, balances, journal entries, postings), deposits, withdrawals, approvals, transfers, webhook replay store. The database itself refuses edits/deletes of entries, unbalanced entries, mixed currencies, overdrafts and illegal status changes |
| `migrations/0005_staff.sql` | Back office: staff, security keys, sessions, one-time links, two-person approval requests and votes, emergency switches (shared with the customer site), data exports, hash-chained append-only audit log; adjustment ledger account; withdrawal approvers must be staff |
| `migrations/0004_kyc.sql` | Verification: profiles (personal data sealed), phone, document submissions and files (files themselves live encrypted outside the database), name screening, AML cases, append-only history. Decisions are final; one open case per rule |
| `migrations/0006_insight.sql` | Closed trades for Performance (`trade_deals`): append-only, currency must match the account, test trades only on demo accounts |
| `migrations/0008_support.sql` | Support and growth: tickets and messages (sealed, append-only, closed stays closed, one open chat), support PIN (hash only) and its checks, invite codes, referrals (once, forward-only, paid only after 30 days), self-referral signals (append-only), partners, commission per deal (held 30 days); `deposits.payer_hash`; ledger kind `promo` |
| `migrations/0007_social.sql` | Copy trading: strategies, investments (own ledger account each), copied deals, weekly fee settlements; new ledger kinds; no self-copy, one active copy, fixed terms, HWM never down, copied/settled once, append-only; test trades on real accounts only with the development flag |
| `migrations/0053_admin_approves.sql` | Owner's rule (2026-12-13): only an active admin approves; an admin's own request runs at once. Replaces the two-person checks in 0005 (approvals), 0023 (bank deposits) and 0050 (legal texts); large or risky withdrawals need an admin's approval. Undo: `down/0053_admin_approves.down.sql` |

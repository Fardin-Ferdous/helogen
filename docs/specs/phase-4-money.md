# Spec: Ledger, wallets, deposit, withdrawal, transfer, history

Built in Phase 4. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Double-entry ledger in integer minor units; append-only; balances derived (cached balance per account, checked by reconciliation)
- [x] State machines: deposit (created, pending, confirmed, failed, cancelled), withdrawal (requested, approved, sent, completed, rejected, cancelled), transfer (one step, append-only) — enforced by database triggers
- [x] Idempotency key on every money request; serializable transactions (one SQL statement per money change)
- [ ] Outbox for payouts — payouts call the provider directly after the hold is committed; move to the outbox with the real provider (Phase 12)
- [x] Webhooks: signature, timestamp (5 min window), replay store, amount confirmed via provider API
- [x] Withdrawals: verified email, balance check inside the statement, same-route-back (card capped at what came in, race-proof), step-up auth, 24 h lock after security changes, two-person approval above limit
- [ ] Free margin from the trading server (Phase 12) and verified KYC profile (Phase 5)
- [x] Transfers: own accounts instantly; to other clients behind feature flag (off; the flow is refused until enabled)
- [x] History: filters, detail, cancel pending withdrawal, CSV export (formula-safe), PDF via Print
- [x] Internal reconciliation (`npm run reconcile`): entries balance, balances match postings, holds match open withdrawals
- [ ] Daily reconciliation against PSPs and trading server with alerts (Phase 10/12, needs real providers)

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass.

# Spec: Support, referral, partners

Built in Phase 9 (2026-12-07). Code: `packages/support` (tickets, chat, help centre, support PIN, invites, partners),
reward and commission money statements in `packages/money/src/repo.ts` (`payReferralReward`, `payPartnerCommission`),
`apps/client-app/app/(app)/support`, `referral`, `partner`, back office `apps/admin-app/app/(staff)/support`,
`referrals`, `partners`, `copy-trading`, `scripts/growth-worker.ts`, tables in `db/migrations/0008_support.sql`.
Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Tickets, chat, knowledge base, support PIN
  - Tickets: topic, subject, messages; customer sees only their own; staff answer, add staff-only notes, assign, close
  - Subjects and messages encrypted at rest (field cipher, bound to the ticket); append-only; a closed ticket stays closed
  - Limits: 5 open tickets, one open chat, 10 new tickets a day, 30 messages in 10 minutes
  - Live chat: the chat window asks for new messages every 3 seconds (customer and staff side)
  - Help centre: 9 articles in English and Bangla, in code (no editor to abuse), searchable, shown as text only
  - Support PIN: 6 digits, not guessable, scrypt hash only, set after "confirm it is you"; staff check right/wrong only;
    3 wrong → locked 1 hour and the customer is emailed; every check logged and shown on the customer's Security page
- [x] Referral rewards held 30 days; fingerprinting blocks self-referral
  - Reward 20 USD when the friend is fully verified and has deposited 100 USD; held 30 days, then paid into the wallet
  - Signals: same device (device cookie hash), same payment (provider fingerprint of card / bank / wallet), same identity
    (verified phone hash or same document file), same network (same sign-in IP in 90 days)
  - Device, payment, identity → blocked automatically (also during the 30 days). Network only, or more than 20
    rewards in 30 days → compliance decides; staff can never approve a pair with a strong signal
  - Customers see "Not eligible" only, never which signal matched
- [x] Partner area scoped separately
  - Customers apply; compliance/admin approve with a rate (0–20 USD per lot), reject, suspend, resume
  - Commission per lot on partner clients' REAL-account trades opened after sign-up and held at least 60 seconds;
    held 30 days, then paid; a self-referred client's commission is blocked
  - The partner area (`/partner`, own layout and tabs) checks the user AND active partner status on every page and shows
    clients only as numbers (C-XXXXXXXX): no names, emails, phone numbers or ids
- [x] Back office: support queue and tickets, caller PIN check on the customer page, invite reward review,
  partners, copy-trading overview (read only; promised in Phase 8)

## Not in this phase

- File attachments on tickets: later (needs the Phase 5 upload pipeline in support; for now customers describe it).
- Real SMS and e-mail delivery: the outbox is filled; sending is Phase 12 (development writes to logs/dev-mail.log).
- Multi-level partner plans, partner payouts in other currencies: later (USD only).
- Chat over WebSockets: polling every 3 seconds is enough at this size; revisit in Phase 10 (reliability).

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass (`npm run verify:phase9`).

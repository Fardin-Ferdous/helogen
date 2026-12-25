# Spec: Back office

Built in Phase 6. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Separate app and domain (production refuses a shared domain); network allow-list in the proxy (required in production; a zero-trust gateway sits in front, Phase 10); device-bound security keys only (synced passkeys refused; optional key-model allow-list)
- [x] Roles: support (masked data), compliance (KYC, AML cases, exports), finance (withdrawals, adjustments), admin (staff, switches, audit) — admins hold no money permission
- [x] Two-person approval: withdrawals above limit, balance adjustments, data exports, kill switches, access changes — enforced in the app and by database triggers
- [x] Tamper-evident audit log (hash chain, append-only, verification on the Audit page)
- [ ] Daily anchoring of the latest audit fingerprint outside the database (Phase 10 job)
- [ ] Step-up (touch the key again) before each approval — sessions are short instead (15 min idle)

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass.

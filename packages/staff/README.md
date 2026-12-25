# @helogen/staff

Back office (Phase 6): staff accounts, security-key sign-in, roles, admin approvals, emergency switches,
data exports and the tamper-evident audit log. PostgreSQL only.

| File | What it does |
| --- | --- |
| `src/config.ts` | Roles (support, compliance, finance, admin), what each may do, who may ask for and approve what, session times, limits |
| `src/service.ts` | `StaffService`: enrolment by one-time link, sign-in with a device-bound security key (synced passkeys refused in production, optional key-model allow-list), sessions, withdrawal approvals, requests an admin approves and their effects, exports, audit |
| `src/repo.ts` | `StaffRepo`: one-time things used in one statement; audit chain verification |
| `src/mask.ts` | Masking for support staff (email, name, phone) |
| `test/staff.test.ts` | 8 tests on PostgreSQL with the real MoneyService, including 4 "GATE" tests |

## The admin approves (owner's rule, 2026-12-13; replaces the two-person rule)

One account per role. The admin may do everything and their own requests take effect at once (the admin's approval
is recorded with the request). Finance, compliance and support ask; nothing happens until an active admin approves.

| Request | Who asks | Who approves | What happens |
| --- | --- | --- | --- |
| Balance adjustment (max 10,000.00) | finance, admin | admin | One ledger entry `adj:<request id>`; the database refuses it unless the request is executed |
| Data export | compliance, admin | admin | A one-time download for the asker, 30 minutes |
| Emergency switch on/off | finance, compliance, admin | admin | Database switch read by the customer site; a pause ends after 24 h |
| Access change (invite, roles, disable) | admin | admin | Nobody can ask to change their own access; changed people sign in again |
| Payment, trading, partner settings; desk close | finance (partner plans and levels: compliance), admin | admin | The database compares every written row with the approved one |
| API keys, launch sign-offs | admin | admin | At once |
| Large/risky withdrawal | (customer) | an admin (finance may approve first; not enough alone) | Approvers must be active staff; the money moves only after an admin's approval (database, 0053) |
| Bank deposit above the limit | (customer) | an admin (finance may approve first) | Up to the limit one finance or admin approval is enough |
| Legal text | compliance, admin write | admin | Then an admin publishes it |

The database checks it a second time (migration 0053): a vote by anyone but an active admin, executing without an
active admin's approval, changing a request, flipping a switch or writing an adjustment without an executed approval
are all refused by triggers.

## Audit log
Every staff action is a row in `audit_log`; each row stores the hash of the one before it. Rows cannot be edited or
deleted (trigger); if someone with database-owner rights switches that off and edits history, `verifyAudit()`
names the first broken row. Copy the latest fingerprint somewhere safe daily, so cutting rows off the end is caught too.

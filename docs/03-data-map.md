# Data map (personal data)

Required for Bangladesh's Personal Data Protection Ordinance 2025 and the licensing country's rules. Retention periods are proposals: **confirm every one with your lawyer before go-live.**

| Data | Purpose | Legal basis | Where stored | Protection | Who can see it | Retention (proposed) |
| --- | --- | --- | --- | --- | --- | --- |
| Email, phone | Login, alerts, 2-step codes | Contract | Postgres `users` | Encrypted at rest | Client; support (masked) | Life of account + 5 years |
| Password hash | Login | Contract | Postgres `users.password_hash` | scrypt hash only (N=2^17), never the password; Argon2id when its package can be added | Nobody | Until changed |
| Passkey public keys, TOTP seed, recovery codes | 2-step login | Contract | Postgres `passkeys`, `totp_factors`, `recovery_codes` | TOTP seed AES-256-GCM encrypted and bound to its user; recovery codes SHA-256 only | Nobody | Until removed |
| Name, date of birth, address, country | KYC/AML | Legal obligation | Postgres `profiles` | Field-encrypted | Client; compliance | Account + 5 years (AML) |
| ID and address documents, selfie | KYC/AML | Legal obligation | Private object storage | Encrypted, virus-scanned, signed links only | Compliance only | Account + 5 years (AML) |
| Economic profile answers | Appropriateness check | Legal obligation | Postgres `economic_profiles` | Encrypted at rest | Client; compliance | Account + 5 years |
| Ledger entries, transactions | Accounting, AML | Legal obligation | Postgres `ledger_*` | Append-only, encrypted at rest | Client (own); finance | 10 years (confirm) |
| Deposits, withdrawals, transfers (amount, method, masked route like `•••• 4242`, provider reference) | Payments, same-route-back, AML | Contract, legal obligation | Postgres `deposits`, `withdrawals`, `withdrawal_approvals`, `transfers` | Amounts fixed by the database; only masked routes, never full card or bank numbers | Client (own); finance | 10 years (confirm) |
| Provider webhook ids | Stop replays | Legitimate interest | Postgres `webhook_events` | Id + time only | Nobody (system) | 90 days (to add a clean-up job) |
| Name, date of birth, address, nationality, economic profile | Verification (KYC), suitability | Legal obligation | Postgres `kyc_profiles` | Sealed with AES-256-GCM, bound to the customer; only country codes readable | Client (own); compliance | 5 years after the relationship ends (confirm) |
| Phone number | Verification, security codes | Legal obligation, contract | Postgres `kyc_profiles` | Sealed; reuse found with a keyed fingerprint, not the number | Client (own); compliance | As above |
| ID and address documents (images/PDF) | Verification | Legal obligation | Private storage (`KYC_STORAGE_DIR`), metadata in `kyc_documents` | Each file encrypted with its own key; random names; virus-scanned; 5-minute owner-only links | Client (own); compliance | 5 years after the relationship ends (confirm) |
| Screening results and AML cases | Anti-money-laundering | Legal obligation | Postgres `screening_results`, `aml_cases` | List entry id and score only, never a copy of the name | Compliance only (Phase 6) | 5 years after the case closes (confirm) |
| Staff name, work email, roles, security-key public keys | Back-office access | Legitimate interest, contract | Postgres `staff_users`, `staff_passkeys` | Public keys only (no secrets); sessions stored as hashes | Admins | Employment + 1 year (confirm) |
| Closed trades (instrument, size, prices, result) | Performance pages, statements, tax reports | Contract, legal obligation (record keeping) | Postgres `trade_deals` | Append-only; read only through the customer's own accounts | Client (own); finance, compliance | 5 years after the relationship ends (confirm) |
| Copy trading: strategies, investments, copied trades, fee settlements | Social trading service, provider fees | Contract | Postgres `strategies`, `investments`, `copy_deals`, `commission_settlements` | Append-only history; terms fixed per investment; investors see only their own copies, providers only totals | Client (own); finance, compliance | 5 years after the relationship ends (confirm) |
| Audit log (who did what, when, from which IP) | Security, accountability, regulation | Legal obligation | Postgres `audit_log` | Append-only, hash-chained | Admin, compliance | 7 years (confirm) |
| Payment method tokens | Refunds, withdrawals | Contract | Postgres `payment_methods` | Provider tokens only, never card numbers | Client (masked) | Until removed |
| Login history: IP, device, location | Security, fraud | Legitimate interest | Postgres `login_events` | Encrypted at rest; unknown emails stored only as a hash | Client; security | 12 months |
| Sessions: IP, browser, last seen | Keep people signed in; "signed-in devices" list | Contract | Postgres `sessions` | Cookie value never stored (SHA-256 only) | Client; security | 30 days after end |
| Trading accounts: number, type, leverage, nickname, trading password hash, history | Run trading accounts | Contract | Postgres `trading_accounts`, `account_events` | Password as scrypt hash only; owner checked on every query | Client; support | Account + 5 years |
| Known devices | New-device alerts | Legitimate interest | Postgres `known_devices` | Device ID stored only as a hash | Nobody | 12 months unused |
| Emails waiting to be sent | Account emails | Contract | Postgres `outbox` | Holds links until sent; cleared after sending | Nobody | 7 days |
| Support tickets and chat (subject, messages, staff notes) | Support | Contract | Postgres `tickets`, `ticket_messages` | Subject and messages encrypted at rest (field cipher, bound to the ticket); append-only | Client (own, without staff notes); support, compliance | 3 years |
| Support PIN and PIN checks | Confirm a caller is the customer | Contract | Postgres `support_pins`, `support_pin_checks` | scrypt hash only; staff can check, never see; checks append-only | Client (sees checks); support (check only) | Life of account |
| Invite codes, referrals, self-referral signals | Rewards; fraud prevention | Contract; legitimate interest | Postgres `referral_codes`, `referrals`, `referral_signals` | Signals store only WHICH check matched (no device id, card or IP); device and payment fingerprints stay hashed in `known_devices` / `deposits.payer_hash` | Client (own invites, no reasons); compliance | 2 years |
| Partners and commission | Partner programme | Contract | Postgres `partners`, `partner_commissions` | Partner sees clients only as numbers (no name, email, phone, id) | Partner (own); compliance, admin, finance | Relationship + 5 years |
| Logs and traces | Operations | Legitimate interest | Log store | No personal data by rule (CLAUDE.md #4) | Engineers | 30 days |

## Client rights we must support
Access (download my data), correction, deletion where law allows (AML records may need to be kept), consent withdrawal for marketing, and a complaint route. Requests are handled in the admin app (Phase 6).

## Breach response
Detect → contain → assess within 24 hours → notify the authority and affected clients within the legal deadline (confirm with counsel) → post-incident review.

## Named roles
- Data protection lead: [NAME]
- Security lead: [NAME]

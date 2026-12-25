# Threat model

Updated at the start of every phase. Method: STRIDE per component (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege).

## What we protect (assets)
| Asset | Why it matters | Worst case |
| --- | --- | --- |
| Client money (ledger balances, wallets) | Direct financial loss | Funds stolen or created from nothing |
| Identity documents and personal data | Legal duty (PDPO 2025), identity theft | Mass leak of passports and addresses |
| Login credentials and sessions | Gateway to everything else | Account takeover, fraudulent withdrawal |
| Admin access | Can move money and see all data | Insider or stolen admin drains accounts |
| Trading-server manager credentials | Can change any trading balance | Balances altered outside the ledger |
| Payment provider keys and webhooks | Credit or debit real money | Fake deposits credited |
| Source code and CI pipeline | Everything is built from here | Backdoor shipped to production |

## Who attacks (actors)
| Actor | Skill | Goal |
| --- | --- | --- |
| Opportunist | Low; uses leaked passwords and bots | Take over weak accounts |
| Fraud ring | Medium; stolen cards and identities, many accounts | Launder money, farm bonuses |
| Targeted attacker | High; phishing, supply chain, zero-days | Drain the platform or steal data |
| Malicious insider | Has legitimate access | Steal funds or data quietly |
| Compromised dependency | Code we did not write | Steal secrets from build or runtime |

## Threats and controls by component
| Component | Top threats (STRIDE) | Controls | Phase |
| --- | --- | --- | --- |
| Login and sessions | S: credential stuffing, SIM swap, phishing. E: session fixation | Argon2id, breached-password check, passkeys/TOTP, no SMS-only, HttpOnly SameSite cookies, rotation, rate limits, new-device alerts | 2 |
| Client API (route handlers, server actions) | E: IDOR, missing auth in server actions. T: mass assignment | Ownership check in every handler, schema validation, deny-by-default, no middleware-only auth | 2–3 |
| Ledger | T: double spend, race conditions, rounding drift. R: untraceable changes | Double-entry, serializable transactions, idempotency keys, state machines, decimal maths, append-only entries, daily reconciliation | 4 |
| Payments and webhooks | S: forged webhooks. T: amount tampering. I: card skimming | Signature + timestamp + replay checks, amount confirmed with PSP API, hosted card fields only, strict CSP | 4 |
| KYC uploads | T: malicious files. I: document leaks | Private encrypted bucket, random names, type/size checks, virus scan, short-lived signed links, field encryption | 5 |
| Admin app | E: stolen admin creds. R: unlogged actions | Separate app and domain, zero-trust access, hardware keys, least privilege, admin approval of every sensitive change by other roles (owner's rule, 2026-12-13; was two-person), tamper-evident audit log | 6 |
| Trading bridge | T: balance changed outside ledger. S: stolen manager creds | Isolated service and network, vault credentials, reconciliation of every change | 3, 12 |
| Social trading and referrals | T: ranking abuse, self-referral | Device and payment fingerprinting, delayed rewards, track-record rules | 8–9 |
| CI/CD and dependencies | T: poisoned package, tampered build | Exact pins, 7-day release age, no install scripts, scans, SBOM, signed provenance, protected branches | 0 |
| Infrastructure | D: DDoS, zone outage. I: open database | WAF/CDN, rate limits, private subnets, multi-zone, encrypted backups in a separate account | 10 |

## Assumptions
- The cloud provider and payment providers are trusted to their stated certifications.
- Staff devices are managed and use hardware keys.
- Anything from a browser, a webhook, a provider or an uploaded file is untrusted until checked.

## Open questions
- Hosting provider and region (affects data residency under PDPO 2025).
- Licence route (own licence vs white-label) affects which regulator's security rules apply.

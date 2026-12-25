# @helogen/kyc

Verification (KYC) and anti-money-laundering (AML), Phase 5. PostgreSQL only.

| File | What it does |
| --- | --- |
| `src/config.ts` | Levels, the USD 2,000 cap before full verification, 30-day rule, limit rates, AML thresholds, document types, upload limits. Business decisions live here only |
| `src/service.ts` | `KycService`: status and levels, profile (sealed), phone codes, uploads, submissions, vendor webhook, signed file links, AML rules; `allowance()` and `withdrawalRisk()` plug into money |
| `src/repo.ts` | `KycRepo`: database access; owner in every query; races handled in single statements |
| `src/files.ts` | `inspectFile`: decides from the bytes what a file is. Only well-formed JPEG/PNG/PDF; refuses polyglots, scripts, data after the image end, PDF JavaScript/launch/attachments/forms (also inside compressed streams), encrypted PDFs, size bombs |
| `src/scan.ts` | Virus scanning: `ClamdScanner` (production, fails closed) and `SignatureScanner` (test virus only, development) |
| `src/blobs.ts` | Private storage: each file encrypted with its own AES-256-GCM key, random 64-hex names, no user input in paths |
| `src/links.ts` | Signed view links: owner-bound, 5 minutes, HMAC |
| `src/screening.ts` | Sanctions/PEP name matching (accents, word order, hyphens, one typo). Demo lists are made-up names |
| `src/vendor.ts` | Verification vendor interface, signed webhooks, `DemoKycVendor` (test Approve/Reject page) |
| `test/files.test.ts` | 8 tests, no database: upload attacks, scanner, storage, links, screening |
| `test/kyc.test.ts` | 12 tests on PostgreSQL with the real MoneyService: levels, cap race, 30-day rule, phone, profile, uploads, submissions, webhooks, links, every AML rule |

| AML rule | Opens a case when | Severity |
| --- | --- | --- |
| `sanctions_hit` | Name matches a sanctions list | Blocks money |
| `document_reuse` | The same file was uploaded by another customer | Blocks money |
| `pep_hit` | Name matches a politically exposed person | Review |
| `high_risk_country` | Residence or nationality on the high-risk list | Review |
| `large_deposit` | One deposit of USD 10,000 or more | Review |
| `structuring` | 3+ deposits in 24 h, each under USD 10,000, totalling USD 9,000+ | Review |
| `rapid_withdrawal` | 80%+ of the last 24 h's deposits going out (USD 1,000+) | Review; that withdrawal needs two staff approvals |
| `phone_reuse` | The same phone number verified on another account | Review |

One open case per customer and rule (database index), so rules can run often without flooding staff.

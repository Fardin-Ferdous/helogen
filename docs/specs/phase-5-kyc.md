# Spec: Economic profile, documents, KYC vendor, 30-day rule, AML

Built in Phase 5. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Steps: email, phone, economic profile, proof of identity, proof of residence (levels: none → basic → full)
- [ ] Real SMS provider (Phase 9; codes go to the dev log until then) and a real verification vendor (Phase 12; test vendor until then)
- [x] Uploads: JPG/PNG/PDF, 10 MB, magic-byte + structure check (polyglots, scripts, PDF actions, compressed streams), virus scan (ClamAV; test signature scanner in development), private encrypted storage (a key per file), signed 5-minute owner-only links
- [x] 30-day countdown from first deposit; pause deposits, transfers, trading when expired (trading pause is passed to the trading server in Phase 12)
- [x] Limits per level from config (USD 2,000 before full verification, race-proof); sanctions and PEP screening (demo lists; licensed provider in production); AML rules raise cases (large deposit, structuring, rapid in-out, high-risk country, document/phone reuse)
- [ ] Staff screens for reviewing cases and documents (Phase 6); periodic re-screening when lists change (Phase 10)

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass.

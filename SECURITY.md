# Security policy

## Reporting a vulnerability
Email [security@yourbrand.com] with steps to reproduce. Do not open a public issue.
We reply within 2 working days and aim to fix critical issues within 7 days.
Safe-harbour: good-faith research that avoids privacy violations, data destruction and service disruption will not face legal action.

## Supported versions
Only the latest release on `main` is supported.

## Standards we follow
| Area | Standard | Target |
| --- | --- | --- |
| App security | OWASP ASVS 5.0 | Level 2 overall; Level 3 for auth, ledger, payments, admin |
| Login | NIST SP 800-63B-4 | Clients AAL2 (passkeys preferred); staff phishing-resistant only |
| Card payments | PCI DSS 4.0.1 | SAQ A: we never handle card numbers |
| Accessibility | WCAG 2.2 | AA |
| Supply chain | SLSA | Signed build provenance on every release |
| Data law | Bangladesh PDPO 2025 + licensing country rules | Confirmed by counsel |

## Controls in place (Phase 0)
- Secret scanning (`npm run scan:secrets` + gitleaks in CI)
- Dependency policy: exact versions, no git/URL sources, known-compromised list (`npm run scan:deps`) + `npm audit` and OSV-Scanner in CI
- 7-day minimum release age for new package versions; dependency install scripts blocked
- Static analysis (CodeQL, Semgrep), container scan (Trivy), SBOM and signed provenance in CI
- Strict CSP with per-request nonce, HSTS preload, frame blocking, COOP/CORP
- Feature flags and kill switches (an admin approves; owner's rule of 2026-12-13)
- Branch protection and CODEOWNERS (see `docs/04-github-branch-protection.md`)

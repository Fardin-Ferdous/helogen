# Roadmap (version 3)

Full version with reasons and standards: Security-First Build Roadmap (Claude Doc, https://claude.ai/artifact/XGjwi6iVc4JZACuQo4DMB1).

| Phase | Weeks | Scope | Gate |
| --- | --- | --- | --- |
| 0 Secure foundations | 1–2 | Repo, CI/CD, scans, flags, threat model, data map | CI blocks a planted secret and a known-vulnerable package |
| 1 Design system in code | 3 | Tokens, components in six states, Storybook, themes, RTL | All components pass accessibility checks in both themes |
| 2 Identity | 4–6 | Sign-up, login, 2-step, sessions, app shell | Credential stuffing, session theft, 2-step bypass fail |
| 3 Accounts + demo | 7–9 | Account types, wizard, actions, demo feed | No cross-user access; feed outage shows stale banner |
| 4 Ledger + money | 10–14 | Ledger, deposits, withdrawals, transfers, history | 10,000 concurrent ops: no double spend, ledger balances |
| 5 KYC + AML | 15–17 | Profile, documents, limits, screening | Upload attacks fail; AML alert fires |
| 6 Back office | 18–20 | Admin app, approvals, audit | One admin alone cannot move money |
| 7 Insight | 21–22 | Calendar, analysis, news, performance | Injection fails; provider outage handled |
| 8 Social trading | 23–25 | Copy engine, commission | Maths exact under load |
| 9 Support + growth | 26–27 | Tickets, chat, referral, partners | Self-referral caught |
| 10 Reliability | 28–29 | Multi-zone, backups, DR, chaos | Failover < 30 min, data loss < 1 min |
| 11 Independent testing | 30–33 | Pen test, ASVS review, usability | No open critical/high findings |
| 12 Go-live | 34+ | Real payments, trading server | First real money reconciled exactly |

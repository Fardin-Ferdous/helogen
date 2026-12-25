# packages

Shared building blocks. Each has `src/` (the code) and `test/` (its tests).

| Folder | What it does |
| --- | --- |
| `config/` | Reads settings at start-up and stops the app if any are missing or unsafe. Never prints secret values. |
| `flags/` | Turns features on and off per user or country. Emergency kill switches (e.g. pause withdrawals) need two people. |
| `security/` | Finds leaked passwords and keys, blocks unsafe packages, builds the security headers for every page. |
| `design-tokens/` | The Helogen colours, gradients, fonts and spacing, turned into CSS for both apps. |
| `ui/` | The Helogen components (buttons, cards, tables, forms, tabs, sidebar, top bar), English and Bangla text, the six screen states. Has a gallery and a browser accessibility audit. |
| `insight/` | Economic calendar, analyst views and news from a provider (every field cleaned, one shared cache, breaker), and Performance (summary, charts data, order history, CSV) for the customer's own accounts. |
| `support/` | Support and growth: tickets and live chat (encrypted, own only), help centre (English/Bangla), support PIN (hash only, 3 tries), invite codes and rewards held 30 days with self-referral checks, partners with commission per lot and a scoped partner area. Reward money moves only through the ledger storage code. |
| `social/` | Copy trading: strategies on real accounts, investments, the copy engine (locks, closing order, stop-loss), high-water-mark fees, risk score, track-record ranking. Money moves only through the ledger storage code. |

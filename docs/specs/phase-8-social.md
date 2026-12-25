# Spec: Social trading

Built in Phase 8 (2026-12-07). Code: `packages/social`, copy money statements in `packages/money/src/repo.ts`
(`startCopy`, `copyNext`, `settleCopy`, `stopCopy`), `apps/client-app/app/(app)/social`, `scripts/copy-worker.ts`,
table changes in `db/migrations/0007_social.sql`. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Strategy accounts, copy ratio, high-water-mark commission, risk score, investor stop-loss
  - Strategy = a provider's own active REAL account (fully verified provider), name, description, fee 0–50 %, minimum
  - Copy ratio: copied volume = floor(deal volume × investor equity ÷ strategy equity); result scaled the same way, cut toward zero
  - Fee only on profit above the high-water mark, weekly (ISO week) and at stop; rate fixed when the copy starts
  - Risk score 1–10 from the biggest fall in 90 days; ranking only with a track record (20 trades over 14 days)
  - Investor stop-loss: at or below the level nothing more is copied and the copy stops; the rest returns to the wallet
- [x] Copy engine uses ledger locks; results tested to the cent
  - Each step is one SQL statement with a row lock on the investment; deals strictly in closing order; week by week
  - 8 engines at once give exactly the result of an independent bigint oracle (equity, fees, returned money, count)

## Not in this phase

- Real provider trades and real copied positions: from the trading server (Phase 12). Until then results are booked
  against a house account; development uses test trades (flag in `system_flags`, never in production).
- Adding money to a running copy, partial withdrawal from a copy: later (stop and start again for now).
- Back-office screens for copy trading: Phase 9 (support); the emergency switch "Pause copy trading" already works.

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass (`npm run verify:phase8`).

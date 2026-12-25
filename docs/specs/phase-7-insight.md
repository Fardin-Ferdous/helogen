# Spec: Analytics and performance

Built in Phase 7 (2026-12-07). Code: `packages/insight`, `apps/client-app/app/(app)/analytics`, `apps/client-app/app/(app)/performance`, `apps/client-app/app/api/performance-csv`, chart components in `packages/ui/src/components/Charts.tsx`, table `trade_deals` (`db/migrations/0006_insight.sql`). Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Economic calendar, analyst views, news via provider adapters with cache and sanitising
  - Provider answers are untrusted JSON: every field is checked and cleaned (text has no markup, hidden or right-to-left characters; links only https on allowed hosts; figures and price levels fixed patterns; times inside a window)
  - One shared cache per feed: live → stale (last good copy, up to 24 h, with a notice) → down (a clear message); circuit breaker; a broken answer never replaces good content
  - Real provider over HTTPS: timeout, no redirects, JSON only, 2 MB cap; required in production
  - Calendar filters: period (in Dhaka days), importance, country. Views and news by instrument
- [x] Performance: summary, equity curve, daily P/L, order history, benefits
  - Summary: net result, closed orders, orders in profit, volume, best/worst, profit, loss, costs
  - "Result over time" (running total of closed orders; true equity with open positions arrives with the trading server in Phase 12) and result per day, with hover, keyboard and table view
  - Order history: newest first, pages by cursor, CSV (formula-safe, 20 downloads per 10 minutes)
  - Benefits: negative balance protection, overnight fees not paid (swap-free), orders without commission
  - Own accounts only (checked in the service and again in SQL); one currency at a time; bigint money

## Not in this phase

- Real closed trades: they arrive from the trading server (Phase 12). In development, demo accounts get test trades (`npm run dev:trades`); the database refuses test trades on real accounts.
- A real news/calendar vendor contract: choose in Phase 12; it plugs into `HttpInsightProvider` (or a small adapter mapping its fields).

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass (`npm run verify:phase7`).

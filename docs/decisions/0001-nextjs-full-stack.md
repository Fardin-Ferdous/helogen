# ADR 0001: Next.js for front end and back end

Date: 2026-12-07 · Status: accepted

## Decision
Build both the client app and the admin app with Next.js 16 (App Router). Back-end logic lives in route handlers and server actions that call shared domain packages (`packages/*`). The owner chose Next.js for the back end.

## How the roadmap's security zones still hold
The security plan asked for a separate ledger service. With one framework we keep the same isolation by:
1. **Ledger as a package with its own database role.** `packages/ledger` (Phase 4) is the only code with a Postgres role that can write `ledger_*` tables. App roles can only call its stored procedures/functions. A bug in a page cannot write a balance.
2. **Two apps, two deployments.** `apps/client-app` and `apps/admin-app` build and deploy separately, on separate domains, with separate secrets. The admin app is never reachable from the public internet without zero-trust access.
3. **Workers outside Next.js.** Outbox relay, reconciler and webhook processing run as small Node workers (Phase 4) sharing the same packages, so long jobs never block web requests.
4. **Trading bridge isolated.** The MT5/trading-server bridge runs as its own worker in its own network segment (Phase 3 design, Phase 12 live).

## Consequences
- One language and toolchain; faster to build with Claude.
- Next.js has regular security releases; we patch within 72 hours of a release (Next.js publishes a monthly security release program).
- Middleware is never the only auth check (a past Next.js advisory allowed middleware bypass).

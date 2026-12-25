# Helogen Client Area — rules for Claude

Helogen is a forex/CFD broker client portal. It handles real people's money and identity documents. Treat every change as security-critical.

## Read first
- `docs/01-roadmap.md` — phases and gates
- `docs/02-threat-model.md` — what we protect and from whom
- `docs/specs/phase-<n>-<module>.md` — the spec for the module you are building
- `packages/design-tokens/src/tokens.json` — the only allowed colours, type and spacing

## Stack
- Next.js 16 (App Router) for both front end and back end (route handlers, server actions), TypeScript strict
- Two apps: `apps/client-app` (clients) and `apps/admin-app` (staff, separate domain, never deployed together)
- PostgreSQL 16 (system of record, ledger), Redis 7 (sessions, rate limits, queues)
- npm workspaces; shared code in `packages/*`

## The 17 rules (never break these)
1. Money is stored as integer minor units and changes only through the ledger module. No other code updates a balance.
2. Every request that touches an account, document or transaction checks ownership on the server. Never trust IDs from the browser.
3. Every money-moving endpoint takes an idempotency key and runs in a serializable transaction.
4. Never log passwords, codes, tokens, card data, ID numbers or full documents.
5. All secrets come from the vault (env at runtime). None in code, committed env files, or chat.
6. All input is validated with a schema on the server, and all output is encoded.
7. Webhooks are rejected unless signature, timestamp and amount check out.
8. Withdrawals, 2-step changes, password changes and leverage changes require re-authentication.
9. New dependencies need a stated reason, an exact version, and must pass `npm run scan`.
10. Every change includes tests for the abuse cases, not only the normal path.
11. Sessions live only in HttpOnly, Secure, SameSite cookies. No tokens in browser storage.
12. Every transaction type has an explicit state machine; code may only make the transitions it allows.
13. Side effects (emails, provider calls, trading-server updates) go through the outbox; every consumer ignores duplicates.
14. Currency maths uses the decimal library and the written rounding rules; the FX rate is saved with each converted transaction.
15. Every outside call has a timeout, retry with backoff and a circuit breaker.
16. Every screen implements all six states (loading, empty, partial, error, offline, success) and uses only design-system components.
17. New features ship behind a feature flag (`@helogen/flags`).

## Next.js specific
- Never rely on middleware alone for auth. Check the session again inside every route handler and server action.
- Server actions are public endpoints: validate input and check ownership in each one.
- Use `server-only` for any module that touches secrets or the database.
- Keep Next.js on the latest patched release; check https://nextjs.org/blog/security before every phase.

## Words on screen
Short, plain, friendly. Headings 2–5 words, sentences under 15 words, buttons are verb + noun, errors say what to do next. Never shorten legal or risk text.

## How to work
1. Restate the task and list open questions.
2. Propose the file plan and schema changes. Wait for approval.
3. Build in small steps. Run `npm test`, `npm run typecheck`, `npm run scan` after each step.
4. Run a security-only review of the diff before finishing.
5. Keep `README.md` and `docs/` current. The old build log and owner reports were removed on the owner's order (2026-12-25); do not recreate them. This repository is public: never commit internal findings, test logins or personal data.

## Never
- Never touch production data, keys or admin access.
- Never disable a test, scanner or lint rule to make CI pass.
- Never add `unsafe-inline` or `unsafe-eval` to the CSP in production.
- Never store card numbers. Card entry happens only on the payment provider's page.

## Brand and UI (owner's order, 2026-12-15)
- The final Helogen logo is the "Helogen" wordmark in `brand/logo/helogen-final/` (white on #4CAF7D, or #4CAF7D on white). Use only these files; do not redraw, recolour or restyle it.
- The current trader dashboard UI is final. Any future UI work must follow its look and patterns.

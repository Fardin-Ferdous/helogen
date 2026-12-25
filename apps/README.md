# apps

The two websites. They are built and deployed separately so a problem in one cannot reach the other.

| Folder | What it is | Built in |
| --- | --- | --- |
| `client-app/` | The trader portal: accounts, deposits, withdrawals, trading, verification | Phases 2–9 |
| `admin-app/` | Staff back office on a separate domain, behind zero-trust access and hardware keys | Phase 6 |

Inside each app: `app/` holds pages and API routes, `lib/` holds server-only helpers, `proxy.ts` adds security headers to every response.

# Deployment notes

What the platform needs outside a developer's computer. Set every value in the host's secret store, never in the repository.
The full list of settings is in `apps/client-app/lib/env.ts` and `apps/admin-app/lib/env.ts`. Each site refuses to start when a required one is missing.

## Parts to run

| Part | How | Notes |
| --- | --- | --- |
| Customer site | `apps/client-app/Dockerfile` | Next.js standalone server |
| Staff site | `apps/admin-app/Dockerfile` | Own domain, never deployed together with the customer site |
| PostgreSQL 16 | Managed or container | Run `npm run db:migrate` before each release |
| Redis 7 | Managed or container | Sessions, rate limits and queues |
| ClamAV | Container (`clamav/clamav`) | Uploads are refused when it does not answer |
| Workers | `copy:worker`, `trade:worker`, `onchain:worker`, `growth:worker`, `payout:worker`, `notify:worker` | Long-running processes; a serverless host cannot run them |
| Private file storage | A disk both sites can reach | Encrypted ID documents, outside the website folder |

Both Dockerfiles copy `public/`, because the standalone server leaves it out. `.dockerignore` keeps secrets and local data out of the build.

## Required in production

| Setting | Customer | Staff | Rule |
| --- | --- | --- | --- |
| `NODE_ENV` | yes | yes | `production` |
| `DATABASE_URL`, `REDIS_URL` | yes | yes | Shared by both sites and the workers |
| `FIELD_KEYS`, `FIELD_KEY_ID` | yes | yes | Same on both sites. Losing the keys means losing the encrypted data |
| `SESSION_SECRET` | optional | yes | 32 or more random characters |
| `WEB_ORIGIN` | yes | yes | https on the customer site |
| `ADMIN_ORIGIN` | no | yes | https, on another hostname than `WEB_ORIGIN` |
| `ADMIN_ALLOWED_IPS` | no | yes | Networks that may reach the staff site; others get "not found" |
| `ADMIN_PORTALS` | no | optional | Separate role portals, for example `finance=https://finance.ops.example.com` |
| `KYC_STORAGE_DIR` | yes | yes | Private document folder |
| `CLAMD_HOST`, `CLAMD_PORT` | yes | yes | Virus scanner |
| `TRUST_PROXY_HOPS` | yes | yes | 1 or more: the number of proxies in front |
| `ADMIN_DEV_LOGIN` | no | off | The staff site refuses to start in production when it is on |

- Staff sign in with security keys only. Create the first admin with `npm run staff:create`; it prints a one-time registration link.
- `HELOGEN_REAL_TRADING=off` switches off trading on real accounts.
- Email, SMS, price and payment keys can be saved on the staff page **API integrations**. A feature without its key stays off.
- Google sign-in: see [google-sign-in-setup.md](google-sign-in-setup.md). MT5: see [mt-bridge.md](mt-bridge.md).

## Check a production build locally

The origins must be https. Without a proxy in front, send the header `x-forwarded-proto: https` yourself.
Never run the `dev:*` scripts against a production database.

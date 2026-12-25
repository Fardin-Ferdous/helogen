# infra

Everything about servers and containers.

| Folder | What it is |
| --- | --- |
| `docker/` | Local PostgreSQL and Redis for development. Only reachable from your own computer; will not start without passwords (create them with `scripts/dev-secrets.ts`). |

Cloud setup (servers, secrets store, firewall) is added once the hosting provider is chosen.

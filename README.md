<p align="center">
  <img src="brand/logo/helogen-final/helogen-final-green-bg-8000.png" alt="Helogen" width="420">
</p>

# Helogen

A web platform for a forex and CFD broker. It has two separate websites that share one database and one set of packages:

- **Helogen Trader** — the customer site: accounts, wallet, deposits, withdrawals, verification, a trading terminal, copy trading and support.
- **Helogen Admin** — the staff site: role-based portals for admin, finance, compliance and support, with approvals and an audit log.

> **Status:** in development. This is not a live brokerage service, and nothing here is financial advice.

## Main features

| Area | What it does |
| --- | --- |
| Sign-in | Email and password, two-step codes, passkeys, Google sign-in, device sessions |
| Accounts and terminal | Demo and real account types, live prices, charts with drawing tools, market and pending orders |
| Money | Double-entry ledger, deposits, withdrawals, transfers, MetaMask deposits checked on chain |
| Verification | Encrypted document uploads, virus scan, name screening, limits |
| Growth | Copy trading, invites, partner commission |
| Staff | Role portals, admin approvals, tamper-evident audit log, reports, Design Studio |
| Languages | English and Bangla |

Card payments, SMS, email, MT5 and some price feeds need your own provider accounts. A feature without its key stays off.

## Built with

Next.js 16 (App Router), React and TypeScript · PostgreSQL 16 · Redis 7 · ClamAV · Docker · npm workspaces

## Folder structure

```
helogen/
├── apps/
│   ├── client-app/       Customer site (port 3000)
│   └── admin-app/        Staff site (port 3100)
├── packages/             Shared code, one job per package
│   ├── accounts/         Trading accounts
│   ├── config/           Settings checks at start-up
│   ├── content/          Editable texts, menus and design settings
│   ├── design-tokens/    Colours, fonts and spacing
│   ├── flags/            Feature switches and emergency stops
│   ├── identity/         Sign-up, sign-in and sessions
│   ├── insight/          Economic calendar, news and performance
│   ├── kyc/              Identity verification and screening
│   ├── market/           Live prices from pluggable providers
│   ├── money/            Ledger, deposits, withdrawals and transfers
│   ├── notify/           Email and SMS messages
│   ├── reports/          Staff reports and exports
│   ├── security/         Secret scanner, package rules, security headers
│   ├── social/           Copy trading
│   ├── staff/            Staff roles, approvals and audit log
│   ├── support/          Tickets, chat, help centre, invites and partners
│   ├── trading/          Orders, positions and trading rules
│   └── ui/               Shared components and translations
├── db/migrations/        Database changes, applied in order
├── infra/docker/         Local PostgreSQL, Redis and ClamAV
├── scripts/              Setup commands and background workers
├── tests/phase-gates/    Whole-system checks for each build phase
├── docs/                 Roadmap, threat model, specs and guides
├── brand/                Logo files
└── .github/              Automatic checks and update rules
```

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.12 or newer and [Docker Desktop](https://www.docker.com/products/docker-desktop/).

**Windows, one step:** open Docker Desktop, then double-click `start-dev.cmd`. It installs packages, creates local passwords, starts the database and opens both sites.

**Any system:**

```bash
npm install
npm run dev:secrets    # creates .env with random local passwords
npm run db:up          # starts PostgreSQL, Redis and ClamAV
npm run db:migrate     # creates the tables
npm run tokens         # builds the colour variables
npm run dev:all        # starts both sites and the workers
```

| Site | Address |
| --- | --- |
| Customer | http://localhost:3000 |
| Staff | http://localhost:3100 |

For staff sign-in outside `start-dev.cmd`, run `npm run dev:staff` once and set `ADMIN_DEV_LOGIN=true` before `npm run dev:all`. This works in development only.

Optional keys are listed in [.env.example](.env.example) and explained in [docs/05-keys-setup.md](docs/05-keys-setup.md). Never commit `.env`.

## Checks

```bash
npm test               # unit tests
npm run test:db        # all tests, with the local database
npm run typecheck      # strict TypeScript
npm run lint           # code rules
npm run scan           # leaked secrets and unsafe packages
```

`npm run scan` also reads your local `.env`, so it can list the keys you put there.

## Read more

- [Roadmap](docs/01-roadmap.md)
- [Threat model](docs/02-threat-model.md)
- [Personal data map](docs/03-data-map.md)
- [Deployment notes](docs/06-deployment.md)
- [Security policy](SECURITY.md)

## Licence and trademarks

No open-source licence is given. All rights reserved unless a file says otherwise.

Coin icons come from [cryptocurrency-icons](https://github.com/atomiclabs/cryptocurrency-icons) (CC0). Payment logos belong to their owners; sources are in [SOURCES.md](apps/client-app/public/brand/pay/SOURCES.md).

# @helogen/identity

Everything about who a person is and how they sign in. Server-side only. Not tied to Next.js.

| File | What it does |
| --- | --- |
| `src/service.ts` | All flows: sign up, confirm email, log in, two-step check, passkeys, sessions, step-up check, password reset and change, anti-phishing code |
| `src/repo.ts` | Storage. `MemoryRepo` (tests, local dev) and `PgRepo` (PostgreSQL). Same rules, tested by one shared test |
| `src/password.ts` | scrypt password hashing, NIST password rules (length + blocklist + leak check, no symbol rules) |
| `src/totp.ts` | Authenticator app codes (RFC 6238) and recovery codes |
| `src/webauthn.ts` | Passkeys (ES256), with its own small, strict CBOR reader |
| `src/ratelimit.ts` | Sliding-window limits, in memory or Redis |
| `src/crypto.ts` | Random tokens, SHA-256, AES-256-GCM field encryption with key rotation |

## Safety rules it enforces

- Same answer whether or not an email has an account (sign-up, login, reset). Unknown emails still run a full password hash.
- Limits: 5 wrong passwords per account per 15 min (from any IP), 30 tries per IP, 5 codes per two-step check, 3 reset emails per account per hour.
- No session exists until every required step is passed.
- Session cookie: 256-bit random, only its SHA-256 is stored, new one at every login, 30 min idle, 12 h maximum.
- Codes, links and challenges work once. "Once" is enforced by single database statements, so racing requests cannot both win.
- Any security change (password, two-step, passkey) signs out other devices, emails the owner and pauses withdrawals for 24 hours.
- Security settings need a fresh "confirm it is you" (5 minutes).

## Tests

```bash
npm test -w @helogen/identity                 # memory storage
PG_TEST_URL=postgres://... npm test -w @helogen/identity   # also PostgreSQL (pg driver)
```

`test/service.test.ts` holds the attack tests (credential stuffing, spraying, stolen cookies, code brute force, replay, races, cloned passkeys).

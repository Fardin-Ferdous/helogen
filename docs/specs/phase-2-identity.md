# Spec: Sign-up, email verify, login, 2-step, reset, sessions, app shell

Built in Phase 2 (2026-12-07). Code: `packages/identity`, `apps/client-app/app/(auth)`, `apps/client-app/app/(app)`. Screens: see the Helogen Client Area UI prototype.

## Requirements

- [x] Sign up with country, email, password (8-64 chars, breached-password check), optional partner code, terms checkbox
- [x] Email verification link (single use, 24h expiry, hashed in DB)
- [x] Login: email + password, then passkey or authenticator code (also passwordless passkey sign-in). SMS: not built — no SMS provider yet; it stays fallback-only when added
- [x] Rate limits: 5 failed logins per account per 15 min, per-IP limits. Invisible bot check: not built — needs a provider account (e.g. Cloudflare Turnstile); hook point is `loginAction`
- [x] Sessions: HttpOnly Secure SameSite=Lax cookie, 12h absolute, 30 min idle, rotate on login and privilege change
- [x] New-device email alert; anti-phishing code shown in every email
- [x] Password reset: single-use token, 30 min expiry, all sessions revoked, 24h withdrawal lock
- [x] App shell: sidebar, top bar, language (EN, BN, RTL ready), theme toggle, six states

## Acceptance

Every requirement has a test, including abuse cases. The phase gate in docs/01-roadmap.md must pass.

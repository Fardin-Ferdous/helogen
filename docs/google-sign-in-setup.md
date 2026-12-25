# Google Sign-In: setup guide

**Status: PENDING REAL-WORLD INPUT.** The code is finished and tested. It does not work for real users until the
owner creates a Google OAuth client and adds its two values. Do not call it live until someone has signed in with a
real Google account from start to finish on the real address.

## What is already built

- "Continue with Google" on the client sign-in and sign-up pages.
- Server-side OpenID Connect with PKCE, `state` and `nonce`. Google's ID token is checked on the server: RS256
  signature against Google's published keys, `iss`, `aud`, `azp`, `exp`, `iat`, `nonce`, and `email_verified`.
- An account is matched by Google's stable user id (`sub`), never by email alone. If the email already belongs to
  an account that has not linked Google, the person is asked to sign in normally and link Google from Security.
- A new person signing up with Google still chooses a country and accepts the terms. The second sign-in step
  (authenticator app or passkey) still applies.
- The client secret is used only on the server. It is never sent to the browser or written to a log.
- Staff portals do not offer Google sign-in.

## Option A: Google OAuth client (recommended)

Google moved these pages under **Google Auth Platform** in Google Cloud Console. Steps as of December 2026:

1. Open https://console.cloud.google.com and create a project (for example "Helogen Trader"), or pick one.
2. Go to **Google Auth Platform → Branding**. Set the app name, the user support email, the app logo (optional),
   the home page, privacy policy and terms links, and the developer contact email.
3. Go to **Audience**. Choose **External**. While the app is in *Testing*, add the Google accounts that may try it
   under **Test users**. When ready for everyone, press **Publish app**.
4. Go to **Data Access**. Add only these scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`.
   These are non-sensitive scopes, so no security review is needed.
5. Go to **Clients → Create client**. Application type: **Web application**. Name: "Helogen web".
   - **Authorised JavaScript origins**
     - Local: `http://localhost:3000`
     - Live: `https://<client domain>` (for example `https://app.helogen.com`)
   - **Authorised redirect URIs**
     - Local: `http://localhost:3000/api/auth/google/callback`
     - Live: `https://<client domain>/api/auth/google/callback`
   The redirect URI must match exactly: same scheme, host, port and path, with no trailing slash.
6. Press **Create**. Copy the **Client ID** and **Client secret**. Google shows the secret in full only once.

### Where to put the values

Pick one. The integrations page wins when both are set.

- **Admin portal → API integrations → Google sign-in** (preferred). One admin pastes the values, a second admin
  approves. They are stored encrypted and used at once, with no restart.
- **Environment** (`.env` on the server or the vault in production):

```
GOOGLE_CLIENT_ID=<the client id, ends with .apps.googleusercontent.com>
GOOGLE_CLIENT_SECRET=<the client secret, starts with GOCSPX->
# Optional. If set it must be exactly <WEB_ORIGIN>/api/auth/google/callback; the app refuses to start otherwise.
GOOGLE_REDIRECT_URI=http://localhost:3000/api/auth/google/callback
```

`WEB_ORIGIN` must be the client app's own address (`http://localhost:3000` locally, `https://...` live). The
redirect URI is always built from it, so the address registered in Google must match `WEB_ORIGIN`.
Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or neither. Never paste them into chat or commit them.

## Option B: Firebase Authentication (already configured locally)

Used only when Option A is empty. `.env` already has the public Firebase web config (project `helogen-trader`), so
the local button currently runs in this mode. To make it work:

1. Firebase console → **Authentication → Sign-in method → Google → Enable**, and set the support email.
2. **Authentication → Settings → Authorised domains**: keep `localhost`, add the live client domain later.

The server still checks the Firebase ID token's signature, issuer, audience, expiry and verified email.

## End-to-end test (needed before calling it live)

1. Restart the client app (only needed for the environment option).
2. Open `/login` and press **Continue with Google**. Google's own page must open (`accounts.google.com`).
3. Sign in with a test user. You come back to `/api/auth/google/callback` and then to the next step.
4. New email: the sign-up form asks for country and terms, then the second-step setup.
5. Existing linked account: you land on the second-step check, then the dashboard.
6. Existing email, not linked: you see "Sign in with your password, then connect Google in Security."
7. Press **Cancel** on Google's page: you return to `/login` with a friendly message and no account change.
8. Check the server logs: no token, code or secret appears in them.

Only after steps 2–8 pass on the real domain may the status change to COMPLETED AND VERIFIED.

Sources for the console steps: https://support.google.com/cloud/answer/15544987 and
https://support.google.com/cloud/answer/15549257

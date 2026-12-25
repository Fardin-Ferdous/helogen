# Adding the real keys (Google sign-in, SMS)

Everything is already built. Until the keys are added, development uses demo versions:
- **Google**: a "Demo Google" page on this site (clearly marked; refused in production).
- **SMS codes**: written to `logs\dev-mail.log` instead of being sent.

When you have the keys, open `.env` in the project folder in Notepad, fill in the lines below, save, and
double-click `start-dev.cmd` again. Nothing else changes.

## 1. Google sign-in

The full, current guide (Google Auth Platform pages, Firebase option, end-to-end test) is in
[google-sign-in-setup.md](google-sign-in-setup.md). The short version:

1. Go to https://console.cloud.google.com → create (or pick) a project.
2. **APIs & Services → OAuth consent screen**: User type *External*, app name *Helogen Trader*, your support
   email; scopes: `openid`, `email`, `profile`. Add yourself as a test user while it is in *Testing*.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → type **Web application**.
   - Authorised JavaScript origins: `http://localhost:3000` (and later `https://<your domain>`)
   - Authorised redirect URIs: `http://localhost:3000/api/auth/google/callback`
     (and later `https://<your domain>/api/auth/google/callback`)
4. Copy the two values into `.env`:

```
GOOGLE_CLIENT_ID=<the client ID, ends with .apps.googleusercontent.com>
GOOGLE_CLIENT_SECRET=<the client secret>
```

Set both or neither. The secret stays on the server only; it is never sent to browsers.

## 2. SMS (BulkSMSBD)

1. Open an account at https://bulksmsbd.net, add balance, and get your **API key**.
2. Ask them to approve a **Sender ID** (for example `HelogenTr`) — 3 to 15 letters or numbers.
3. Put into `.env`:

```
SMS_PROVIDER=bulksmsbd
SMS_API_KEY=your-api-key
SMS_SENDER_ID=HelogenTr
```

Production refuses to start without these three (phone codes must really be sent).
Only Bangladesh mobile numbers (+8801…) are sent through this gateway.

## What we never ask for
No private keys, no passwords of your Google or BulkSMSBD account — only the values above.

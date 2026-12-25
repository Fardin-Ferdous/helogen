// Server-side only. Fails fast at boot if configuration is wrong.
import { loadEnv, baseSchema } from '@helogen/config';

export const env = loadEnv({
  ...baseSchema,
  WEB_ORIGIN: { kind: 'url', protocols: ['https:', 'http:'], default: 'http://localhost:3000' },
  DATABASE_URL: { kind: 'url', protocols: ['postgres:', 'postgresql:'], optional: true },
  // Connections per server process. Serverless hosting runs several processes, so each one gets fewer.
  DB_POOL_MAX: { kind: 'int', default: 20, min: 2, max: 50 },
  // Hosting without background workers (Vercel): the trade, copy and growth engines run inside the site while
  // somebody has live prices open, and once a day from /api/jobs/engines (needs CRON_SECRET). Off = scripts/*-worker.ts.
  // Public demo: every page shows the demo notice (the usual announcement bar) before any staff announcement.
  DEMO_SITE: { kind: 'bool', default: false },
  INLINE_ENGINES: { kind: 'bool', default: false },
  CRON_SECRET: { kind: 'secret', optional: true, minLength: 32 },
  REDIS_URL: { kind: 'url', protocols: ['redis:', 'rediss:'], optional: true },
  SESSION_SECRET: { kind: 'secret', optional: true },
  // Field encryption keys: "k1:<base64 32 bytes>,k2:<...>". New data uses FIELD_KEY_ID.
  FIELD_KEYS: { kind: 'secret', optional: true },
  FIELD_KEY_ID: { kind: 'string', default: 'k1' },
  // How many proxies in front of the app add to X-Forwarded-For (0 = do not trust the header).
  TRUST_PROXY_HOPS: { kind: 'int', default: 0, min: 0, max: 5 },
  // Check new passwords against known leaks (Have I Been Pwned, k-anonymity: only 5 hash characters leave).
  BREACH_CHECK: { kind: 'bool', default: true },
  APP_VERSION: { kind: 'string', default: '0.1.0' },
  // SMS gateway for phone codes (OTP): "bulksmsbd". Without it, development writes codes to logs/dev-mail.log.
  SMS_PROVIDER: { kind: 'string', optional: true },
  SMS_API_KEY: { kind: 'secret', optional: true, minLength: 8 }, // BulkSMSBD keys are about 20 characters
  SMS_SENDER_ID: { kind: 'string', optional: true },
  // Sign in with Google (console.cloud.google.com → Credentials → OAuth client, type "Web application").
  // Authorised redirect URI: <WEB_ORIGIN>/api/auth/google/callback. Without them, development shows a demo Google page.
  GOOGLE_CLIENT_ID: { kind: 'string', optional: true },
  GOOGLE_CLIENT_SECRET: { kind: 'secret', optional: true, minLength: 20 }, // "GOCSPX-" + 28 characters
  // Optional. Must equal <WEB_ORIGIN>/api/auth/google/callback (checked in lib/google.ts); defaults to that.
  GOOGLE_REDIRECT_URI: { kind: 'string', optional: true },
  // Sign in with Google through Firebase Authentication (owner, 2026-12-08). The PUBLIC web config of the Firebase
  // project (Firebase console → Project settings → Your apps → Web). Not secrets; no service account is needed.
  // Used when GOOGLE_CLIENT_ID is not set. All four or none.
  FIREBASE_API_KEY: { kind: 'string', optional: true },
  FIREBASE_AUTH_DOMAIN: { kind: 'string', optional: true },
  FIREBASE_PROJECT_ID: { kind: 'string', optional: true },
  FIREBASE_APP_ID: { kind: 'string', optional: true },
  // Live prices (Phase 10 step 5). Binance public market data, no key. Optional: another allow-listed Binance host.
  BINANCE_API_URL: { kind: 'url', protocols: ['https:'], optional: true },
  // Forex, metals, oil and indices (Step 7): TraderMade live prices (tradermade.com → My account → API key).
  // Without a key, those symbols have no price and cannot be traded. Staff pick the provider per symbol.
  TRADERMADE_API_KEY: { kind: 'secret', optional: true, minLength: 8 },
  // Fewest milliseconds between two TraderMade requests (every request counts on the plan).
  TRADERMADE_MIN_GAP_MS: { kind: 'int', default: 1000, min: 250, max: 60000 },
  // Every market (2026-12-14): Twelve Data streaming prices (twelvedata.com → Dashboard → API keys). Business plan with
  // WebSocket needed. Normally saved on the API integrations page instead; this is the fallback.
  TWELVEDATA_API_KEY: { kind: 'secret', optional: true, minLength: 16 },
  // Private folder for encrypted ID documents (never inside the website). Default: <project>/.data/kyc
  KYC_STORAGE_DIR: { kind: 'string', optional: true },
  // ClamAV virus scanner (clamd). Default 127.0.0.1:3310 (infra/docker). Uploads are refused when it does not answer.
  CLAMD_HOST: { kind: 'string', optional: true },
  CLAMD_PORT: { kind: 'int', default: 3310, min: 1, max: 65535 },
  // Economic calendar, analyst views and news (Phase 7). Without a URL, development uses test content.
  INSIGHT_PROVIDER_URL: { kind: 'url', protocols: ['https:'], optional: true },
  INSIGHT_PROVIDER_KEY: { kind: 'secret', optional: true },
  // Hosts that news links may open (comma list, e.g. "reuters.com,fxstreet.com"). Others show without a link.
  INSIGHT_LINK_HOSTS: { kind: 'string', optional: true },
  // MetaMask deposits: the company's public wallet address is set in the Admin CMS (Deposit wallet), not here.
  // Optional networks and tokens as JSON ({"networks":[...],"tokens":[...]}). Default: the real networks; testnets are refused.
  CRYPTO_NETWORKS_JSON: { kind: 'string', optional: true },
});

// Checked when the server starts, not while `next build` collects pages (the build has no runtime secrets).
if (env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
  for (const k of ['DATABASE_URL', 'REDIS_URL', 'FIELD_KEYS'] as const) {
    if (!env[k]) throw new Error(`${k} is required in production`);
  }
  if (!env.WEB_ORIGIN.startsWith('https://')) throw new Error('WEB_ORIGIN must be https in production');
  if (!env.GOOGLE_CLIENT_ID !== !env.GOOGLE_CLIENT_SECRET) throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither (then the Google button is hidden)');
  if (!env.CLAMD_HOST) throw new Error('CLAMD_HOST is required in production (virus scanning of uploads)');
  // SMS keys may come from the Admin portal's API integrations page instead of SMS_*; without either, sending a phone
  // code fails loudly in production (never written to a log), so no code is silently lost.
  if (!env.KYC_STORAGE_DIR) throw new Error('KYC_STORAGE_DIR is required in production (private encrypted document storage)');
  if (env.TRUST_PROXY_HOPS < 1) throw new Error('TRUST_PROXY_HOPS must be at least 1 in production (the app runs behind a proxy)');
}
{
  const fb = [env.FIREBASE_API_KEY, env.FIREBASE_AUTH_DOMAIN, env.FIREBASE_PROJECT_ID, env.FIREBASE_APP_ID];
  if (fb.some(Boolean) && !fb.every(Boolean)) throw new Error('Set all of FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID and FIREBASE_APP_ID, or none');
  if (env.FIREBASE_PROJECT_ID) {
    if (!/^AIza[0-9A-Za-z_-]{35}$/.test(env.FIREBASE_API_KEY!)) throw new Error('FIREBASE_API_KEY looks wrong');
    if (!/^[a-z0-9-]{4,40}$/.test(env.FIREBASE_PROJECT_ID)) throw new Error('FIREBASE_PROJECT_ID looks wrong');
    if (!/^[a-z0-9.-]{4,100}$/.test(env.FIREBASE_AUTH_DOMAIN!)) throw new Error('FIREBASE_AUTH_DOMAIN must be a host name like my-app.firebaseapp.com');
    if (!/^1:\d{5,20}:web:[0-9a-f]{6,40}$/.test(env.FIREBASE_APP_ID!)) throw new Error('FIREBASE_APP_ID looks wrong');
  }
}
if (env.DATABASE_URL && !env.FIELD_KEYS) {
  throw new Error('FIELD_KEYS is required when DATABASE_URL is set (run: npm run dev:secrets)');
}

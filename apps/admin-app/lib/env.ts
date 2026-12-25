// Server-side only. Fails fast at boot if configuration is wrong.
import { loadEnv, baseSchema } from '@helogen/config';

export const env = loadEnv({
  ...baseSchema,
  ADMIN_ORIGIN: { kind: 'url', protocols: ['https:', 'http:'], default: 'http://localhost:3100' },
  WEB_ORIGIN: { kind: 'url', protocols: ['https:', 'http:'], default: 'http://localhost:3000' },
  DATABASE_URL: { kind: 'url', protocols: ['postgres:', 'postgresql:'], optional: true },
  REDIS_URL: { kind: 'url', protocols: ['redis:', 'rediss:'], optional: true },
  SESSION_SECRET: { kind: 'secret', optional: true },
  FIELD_KEYS: { kind: 'secret', optional: true },
  FIELD_KEY_ID: { kind: 'string', default: 'k1' },
  TRUST_PROXY_HOPS: { kind: 'int', default: 0, min: 0, max: 5 },
  APP_VERSION: { kind: 'string', default: '0.1.0' },
  KYC_STORAGE_DIR: { kind: 'string', optional: true },
  CLAMD_HOST: { kind: 'string', optional: true },
  CLAMD_PORT: { kind: 'int', default: 3310, min: 1, max: 65535 },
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
  // Development only: one-time staff sign-in links in logs/dev-mail.log (a robot cannot press a security key).
  ADMIN_DEV_LOGIN: { kind: 'bool', default: false },
  // Approved security-key models (AAGUIDs, comma separated). Empty = any device-bound key.
  ADMIN_ALLOWED_AAGUIDS: { kind: 'string', optional: true },
  // Zero-trust: only these networks reach the back office (comma-separated IPs or IPv4 CIDRs). Required in production.
  ADMIN_ALLOWED_IPS: { kind: 'string', optional: true },
  // Separate staff portals: role=origin pairs ("finance=https://finance.ops.example.com,support=..."). Empty: development
  // uses finance.localhost etc.; production has none.
  ADMIN_PORTALS: { kind: 'string', optional: true },
});

// Checked when the server starts, not while `next build` collects pages (the build has no runtime secrets).
if (env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
  for (const k of ['DATABASE_URL', 'REDIS_URL', 'SESSION_SECRET', 'FIELD_KEYS', 'ADMIN_ALLOWED_IPS', 'KYC_STORAGE_DIR', 'CLAMD_HOST'] as const) {
    if (!env[k]) throw new Error(`${k} is required in production`);
  }
  if (!env.ADMIN_ORIGIN.startsWith('https://')) throw new Error('ADMIN_ORIGIN must be https in production');
  if (env.ADMIN_DEV_LOGIN) throw new Error('ADMIN_DEV_LOGIN must be off in production (staff sign in with security keys only)');
  if (env.TRUST_PROXY_HOPS < 1) throw new Error('TRUST_PROXY_HOPS must be at least 1 in production');
  if (new URL(env.ADMIN_ORIGIN).hostname === new URL(env.WEB_ORIGIN).hostname) throw new Error('The back office needs its own domain (ADMIN_ORIGIN must differ from WEB_ORIGIN)');
}
if (env.DATABASE_URL && !env.FIELD_KEYS) throw new Error('FIELD_KEYS is required when DATABASE_URL is set (run: npm run dev:secrets)');

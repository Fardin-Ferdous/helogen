/**
 * Builds the one IdentityService for this server process.
 * Real storage (PostgreSQL + Redis) when configured; in local development without them,
 * memory storage is used and everything is lost on restart (a warning is printed).
 */
import { appendFileSync } from 'node:fs';
import { IdentityService, MemoryRepo, PgRepo, RateLimiter, hibpChecker, noBreachCheck, type IdentityRepo } from '@helogen/identity';
import { t } from '@helogen/ui';
import { env } from './env';
import { deps } from './deps';

async function build(): Promise<IdentityService> {
  const d = await deps();
  const repo: IdentityRepo = d.query ? new PgRepo(d.query) : new MemoryRepo();
  if (env.NODE_ENV !== 'production') {
    // No mail sender yet (Phase 9 adds it). In development, print each email so links can be tested.
    const enqueue = repo.enqueueEmail.bind(repo);
    repo.enqueueEmail = async (key, payload) => {
      const text = `\n[dev-mail] ${new Date().toISOString()} ${String(payload.template)} → ${String(payload.to)}\n${JSON.stringify(payload.vars, null, 2)}\n`;
      console.info(text);
      if (process.env.DEV_MAIL_FILE) { try { appendFileSync(process.env.DEV_MAIL_FILE, text); } catch { /* optional */ } }
      return enqueue(key, payload);
    };
  }
  const origin = new URL(env.WEB_ORIGIN);
  return new IdentityService({
    repo,
    limiter: new RateLimiter(d.store),
    cipher: d.cipher,
    // The passkey and authenticator names follow the brand texts (Admin CMS), read when used.
    rp: { id: origin.hostname, origin: origin.origin, get name() { return t('en', 'brand.site'); } },
    issuer: () => t('en', 'brand.company'),
    appOrigin: origin.origin,
    breach: env.BREACH_CHECK ? hibpChecker(fetch) : noBreachCheck,
  });
}

// The key changes when the service changes shape, so a running dev server builds it again after an update.
const g = globalThis as typeof globalThis & { __helogenIdentity3?: Promise<IdentityService> };
/** Shared across hot reloads so development does not lose memory accounts on every edit. */
export function identity(): Promise<IdentityService> {
  return (g.__helogenIdentity3 ??= build());
}

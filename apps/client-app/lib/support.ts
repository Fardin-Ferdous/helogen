/**
 * The SupportService (tickets, chat, support PIN) and GrowthService (invites, partners) for this server process.
 * Both need PostgreSQL. The growth ENGINE (linking sign-ups, self-referral checks, paying rewards and commission)
 * runs as its own process (scripts/growth-worker.ts); pages only read and take requests.
 */
import { redirect } from 'next/navigation';
import { createHmac, randomBytes } from 'node:crypto';
import { SupportService, SupportRepo, GrowthService, GrowthRepo, MarketingService } from '@helogen/support';
import { LedgerRepo } from '@helogen/money';
import { RateLimiter } from '@helogen/identity';
import { deps } from './deps';
import { kyc } from './kyc';
import { env } from './env';

type Services = { support: SupportService; growth: GrowthService; marketing: MarketingService };
const g = globalThis as typeof globalThis & { __helogenSupport21?: Promise<Services | null> };

export function supportServices(): Promise<Services | null> {
  return (g.__helogenSupport21 ??= (async () => {
    const d = await deps();
    if (!d.query) return null;
    const k = await kyc();
    const growth = new GrowthService({
      repo: new GrowthRepo(d.query), ledger: new LedgerRepo(d.query),
      compliance: k ? { allowance: (id) => k.kyc.allowance(id) } : undefined,
    });
    return {
      support: new SupportService({ repo: new SupportRepo(d.query), cipher: d.cipher, limiter: new RateLimiter(d.store) }),
      growth,
      // Step 21: the visitor hash key is derived from the session secret (vault), never stored. Without one (local
      // memory mode) a random key per process still keeps IPs out of the database.
      marketing: new MarketingService({ query: d.query, clickKey: createHmac('sha256', env.SESSION_SECRET ?? randomBytes(32).toString('hex')).update('halcyon/campaign-click/v1').digest('hex'), inviteCode: (u) => growth.inviteCode(u) }),
    };
  })());
}

/**
 * Partner area guard: the signed-in user must be an ACTIVE partner, otherwise back to the Invite page.
 * Every partner page calls requireUser() and then this, before reading anything.
 */
export async function partnerOrLeave(userId: string) {
  const s = await supportServices();
  if (!s) redirect('/referral');
  const partner = await s.growth.requirePartner(userId).catch(() => null);
  if (!partner) redirect('/referral');
  return { growth: s.growth, marketing: s.marketing, partner };
}

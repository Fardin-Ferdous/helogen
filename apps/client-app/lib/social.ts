/**
 * The one SocialService (copy trading) for this server process. Needs PostgreSQL (money moves through the ledger).
 * The copy ENGINE runs as its own process (scripts/copy-worker.ts); pages only start/stop copies and show results.
 */
import { SocialService, SocialRepo } from '@helogen/social';
import { LedgerRepo } from '@helogen/money';
import { deps } from './deps';
import { controls } from './controls';
import { kyc } from './kyc';

const g = globalThis as typeof globalThis & { __helogenSocial?: Promise<SocialService | null> };

export function social(): Promise<SocialService | null> {
  return (g.__helogenSocial ??= (async () => {
    const d = await deps();
    if (!d.query) return null;
    const c = controls();
    const k = await kyc();
    return new SocialService({
      repo: new SocialRepo(d.query), ledger: new LedgerRepo(d.query),
      paused: (key) => c.paused(key),
      compliance: k ? { allowance: (id) => k.kyc.allowance(id) } : undefined,
    });
  })());
}

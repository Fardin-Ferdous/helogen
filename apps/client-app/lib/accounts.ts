// The one AccountsService for this server process.
import { AccountsService, AccountTypeCatalog, MemoryAccountsRepo, PgAccountsRepo, openOnAccount, type Actor } from '@helogen/accounts';
import { RateLimiter } from '@helogen/identity';
import { LedgerRepo } from '@helogen/money';
import { deps } from './deps';
import { identity } from './identity';
import { requireUser } from './session';

const g = globalThis as typeof globalThis & { __helogenAccounts5?: Promise<AccountsService> };

export function accounts(): Promise<AccountsService> {
  return (g.__helogenAccounts5 ??= (async () => {
    const d = await deps();
    // realBalance comes from the ledger in Phase 4; until then real accounts show 0.
    // Real balances come from the ledger (Phase 4).
    const ledger = d.query ? new LedgerRepo(d.query) : null;
    return new AccountsService({
      repo: d.query ? new PgAccountsRepo(d.query) : new MemoryAccountsRepo(), cipher: d.cipher, limiter: new RateLimiter(d.store),
      realBalance: async (id) => (ledger ? ledger.balanceOfTrading(id) : 0n),
      // Account types are read from the database and re-read every 15 seconds, so an approved change shows quickly.
      catalog: new AccountTypeCatalog(d.query ?? undefined),
      // Open trades, pending orders or a copy strategy on an account stop archiving it (they would be stranded).
      archiveBlock: d.query ? openOnAccount(d.query) : undefined,
    });
  })());
}

/** The signed-in user as an accounts "actor". Call at the top of every accounts page and action. */
export async function requireActor(): Promise<Actor> {
  return (await requireActorSession()).actor;
}

/** Same check, plus the full user and session for pages that also show security info. */
export async function requireActorSession() {
  const { user, session } = await requireUser();
  return { user, session, actor: { user, reauthOk: (await identity()).hasRecentReauth(session) } satisfies Actor };
}

// MetaMask deposit check (Phase 10 step 7). GET: where this checkout stands (and re-counts confirmations).
// POST (same-origin JSON) { txHash }: checks that transaction on the network itself. Only the deposit's owner can
// use a checkout; someone else's looks missing. The browser never decides the amount or that money arrived.
import { currentUser, currentLocale } from '@/lib/session';
import { json, guarded } from '@/lib/api';
import { identity } from '@/lib/identity';
import { money } from '@/lib/money';
import { deps } from '@/lib/deps';
import { say } from '@/lib/words';
import { RateLimiter } from '@helogen/identity';
import { ONCHAIN_MESSAGES, type MoneyActor } from '@helogen/money';

type Ctx = { params: Promise<{ ref: string }> };
const LIMIT = { name: 'onchain-check', max: 30, windowMs: 60_000 } as const;

async function setup(ref: string) {
  const sess = await currentUser();
  if (!sess) return { error: json({ ok: false, error: 'signed_out' }, 401) };
  const m = await money();
  if (!m?.onchain) return { error: json({ ok: false, error: 'not_found' }, 404) };
  const ids = await identity();
  const actor: MoneyActor = { user: { id: sess.user.id, emailVerifiedAt: sess.user.emailVerifiedAt, status: sess.user.status }, reauthOk: ids.hasRecentReauth(sess.session), withdrawalLockedUntil: ids.withdrawalLockedUntil(sess.user) };
  const c = await m.onchain.checkout(ref);
  const deposit = c ? await m.money.getDeposit(actor, c.depositId) : null;
  if (!c || !deposit) return { error: json({ ok: false, error: 'not_found' }, 404) };
  if (!(await new RateLimiter((await deps()).store).hit(LIMIT, sess.user.id)).allowed) return { error: json({ ok: false, error: 'rate' }, 429) };
  return { m, onchain: m.onchain, actor, c, ref };
}

type S = Exclude<Awaited<ReturnType<typeof setup>>, { error: Response }>;
async function check(s: S, txHash: unknown) {
  const r = await s.onchain.verify(s.ref, txHash);
  if (r.ok && r.status === 'succeeded') await s.m.money.syncDeposit(s.actor, 'onchain', s.ref);
  const d = await s.m.money.getDeposit(s.actor, s.c.depositId);
  return { r, depositStatus: d?.status ?? 'pending' };
}

export async function GET(_req: Request, ctx: Ctx): Promise<Response> {
  try {
    const s = await setup((await ctx.params).ref);
    if ('error' in s) return s.error!;
    if (s.c.status !== 'confirming' && s.c.status !== 'succeeded') {
      const d = await s.m.money.getDeposit(s.actor, s.c.depositId);
      return json({ ok: true, status: s.c.status, depositStatus: d?.status ?? 'pending', confirmations: 0, need: s.c.network.confirmations });
    }
    const { r, depositStatus } = await check(s, null);
    return json({ ok: true, status: r.ok ? r.status : s.c.status, depositStatus, confirmations: r.ok ? r.confirmations : 0, need: s.c.network.confirmations });
  } catch (e) {
    console.error('[onchain]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  return guarded(request, async (body) => {
    const s = await setup((await ctx.params).ref);
    if ('error' in s) return s.error!;
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const { r, depositStatus } = await check(s, typeof b.txHash === 'string' ? b.txHash.slice(0, 80) : null);
    if (!r.ok) return json({ ok: false, code: r.code, message: say(await currentLocale(), ONCHAIN_MESSAGES[r.code]) }, r.code === 'network' ? 503 : 422);
    return json({ ok: true, status: r.status, depositStatus, confirmations: r.confirmations, need: s.c.network.confirmations });
  });
}

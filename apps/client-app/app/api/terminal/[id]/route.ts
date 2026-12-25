// Helogen web terminal API (own account only). GET: balance, equity, margin, open trades and recent closed trades
// (runs the stop-loss / take-profit / stop-out check for this account first). POST (same-origin JSON):
// { action: 'open' | 'close' | 'modify' | 'preview' | 'place' | 'modifyPending' | 'cancelPending', ... }. Prices are never read from the request: the server takes them from
// the live market feed. The session is checked here, in every call (never only in middleware).
import { currentUser, currentLocale } from '@/lib/session';
import { json, guarded } from '@/lib/api';
import { identity } from '@/lib/identity';
import { lookFlags } from '@/lib/look';
import { controls } from '@/lib/controls';
import { trading, tradeAccount, systemAccount } from '@/lib/trading';
import { say } from '@/lib/words';
import type { Actor } from '@helogen/accounts';
import { TRADE_MESSAGES } from '@helogen/trading';
import { RateLimiter } from '@helogen/identity';
import { deps } from '@/lib/deps';

const PREVIEW_LIMIT = { name: 'trade-preview', max: 120, windowMs: 60_000 } as const;

type Ctx = { params: Promise<{ id: string }> };
const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body, big), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function setup(id: string) {
  const sess = await currentUser();
  if (!sess) return { error: json({ ok: false, error: 'signed_out' }, 401) };
  if (!lookFlags().isOn('accounts.trade') || !controls().flags.isOn('trading.web', { subjectId: sess.user.id })) return { error: json({ ok: false, error: 'not_found' }, 404) };
  const svc = await trading();
  if (!svc) return { error: json({ ok: false, error: 'unavailable' }, 503) };
  const actor: Actor = { user: sess.user, reauthOk: (await identity()).hasRecentReauth(sess.session) };
  const account = await tradeAccount(actor, id);
  // Someone else's account and a missing one look the same.
  if (!account || account.status !== 'active') return { error: json({ ok: false, error: 'not_found' }, 404) };
  return { svc, account, userId: sess.user.id };
}

export async function GET(_req: Request, ctx: Ctx): Promise<Response> {
  try {
    const s = await setup((await ctx.params).id);
    if ('error' in s) return s.error!;
    await s.svc.sweep(systemAccount, { tradingAccountId: s.account.id, userId: s.userId });
    const [sum, hist, ord] = await Promise.all([s.svc.summary(s.userId, s.account), s.svc.closedTrades(s.userId, s.account, 50), s.svc.orders(s.userId, s.account)]);
    if (!sum.ok || !hist.ok || !ord.ok) return json({ ok: false, error: 'not_found' }, 404);
    return out({ ok: true, summary: sum.summary, closed: hist.trades, pending: ord.pending, ordersDone: ord.done, spreadPercent: s.account.spreadPercent ?? 100 });
  } catch (e) {
    console.error('[terminal]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  return guarded(request, async (body) => {
    const s = await setup((await ctx.params).id);
    if ('error' in s) return s.error!;
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const locale = await currentLocale();
    // Margin preview for the order form: read only, so it works even in read-only mode.
    if (b.action === 'preview') {
      if (!(await new RateLimiter((await deps()).store).hit(PREVIEW_LIMIT, s.userId)).allowed) return json({ ok: false, code: 'rate', message: say(locale, TRADE_MESSAGES.rate) }, 429);
      const pv = await s.svc.preview(s.userId, s.account, { symbol: b.symbol, side: b.side, volume: b.volume, stopLoss: b.stopLoss, takeProfit: b.takeProfit, price: b.price });
      return pv.ok ? out(pv) : json({ ok: false, code: pv.code, message: say(locale, pv.message) }, 422);
    }
    // Emergency read-only switch (admin, two-person): no new trades or level changes. Closing stays allowed
    // because it only lowers the customer's risk.
    // Cancelling a pending order only lowers risk, like closing: allowed in read-only mode too.
    if (b.action === 'cancelPending') {
      const c = await s.svc.cancelPending(s.userId, s.account, { orderId: b.orderId });
      return c.ok ? out({ ok: true, orderId: c.order.id }) : json({ ok: false, code: c.code, message: say(locale, c.message) }, 422);
    }
    if (b.action !== 'close' && (await controls().paused('read_only_mode'))) return json({ ok: false, code: 'off', message: say(locale, TRADE_MESSAGES.off) }, 503);
    if (b.action === 'place' && !controls().flags.isOn('trading.pending', { subjectId: s.userId })) return json({ ok: false, code: 'off', message: say(locale, TRADE_MESSAGES.off) }, 404);
    const r = b.action === 'open' ? await s.svc.open(s.userId, s.account, { symbol: b.symbol, side: b.side, volume: b.volume, stopLoss: b.stopLoss, takeProfit: b.takeProfit, idempotencyKey: b.idempotencyKey })
      : b.action === 'close' ? await s.svc.close(s.userId, s.account, { positionId: b.positionId, idempotencyKey: b.idempotencyKey })
      : b.action === 'place' ? await s.svc.placePending(s.userId, s.account, { symbol: b.symbol, side: b.side, volume: b.volume, price: b.price, stopLoss: b.stopLoss, takeProfit: b.takeProfit, idempotencyKey: b.idempotencyKey })
      : b.action === 'modifyPending' ? await s.svc.modifyPending(s.userId, s.account, { orderId: b.orderId, stopLoss: b.stopLoss, takeProfit: b.takeProfit })
      : b.action === 'modify' ? await s.svc.modify(s.userId, s.account, { positionId: b.positionId, stopLoss: b.stopLoss, takeProfit: b.takeProfit })
      : null;
    if (!r) return json({ ok: false, error: 'bad_request' }, 400);
    if (!r.ok) return json({ ok: false, code: r.code, message: say(locale, r.message) }, r.code === 'rate' ? 429 : 422);
    return 'order' in r ? out({ ok: true, orderId: r.order.id, ticket: r.order.ticket }) : out({ ok: true, positionId: r.position.id, ticket: r.position.ticket });
  });
}

/**
 * Liquidity provider (LP) orders for A-book trades (platform brief Step 9).
 *
 * The LP order is written in the same statement as the customer's trade (open or close), so it can never be lost.
 * The trade worker then sends it with LpDispatcher: a timeout and circuit breaker on every call, retries with growing
 * waits, and the LP order id as the idempotency key (a repeat send returns the first answer). The customer's trade
 * never waits for the LP: the house is covered as soon as the LP fills.
 *
 * Only a sandbox LP exists for now (no real orders, refused in production). A real LP is one more class with this
 * interface, usually over FIX; it needs the LP's host, sender/target ids and credentials (see REPORT.md).
 */
import type { Query } from '@helogen/identity';
import type { Side } from './contract.ts';

export interface LpOrderRequest { clientOrderId: string; symbol: string; side: Side; volumeCentilots: number }
export type LpResult = { status: 'filled'; price: string; ref: string } | { status: 'rejected'; reason: string };
export interface LiquidityProvider {
  /** Short id saved with each LP order (lower case). */
  readonly id: string;
  readonly label: string;
  /** Sends real orders. Only live LPs may run on the production site. */
  readonly live: boolean;
  /** Must return the first answer again for a clientOrderId it has seen. */
  send(o: LpOrderRequest): Promise<LpResult>;
}

const DECIMAL = /^\d{1,12}(\.\d{1,12})?$/;
const REF = /^[A-Za-z0-9._:-]{1,100}$/;

/** Sandbox LP: fills at our own current price. Sends nothing anywhere; refused in production. */
export class SandboxLiquidityProvider implements LiquidityProvider {
  readonly id = 'sandbox';
  readonly label = 'Sandbox LP (no real orders)';
  readonly live = false;
  private readonly done = new Map<string, LpResult>();
  constructor(private readonly opts: { price(symbol: string, side: Side): Promise<string | null>; mode?: () => 'ok' | 'reject' | 'down' }) {}
  async send(o: LpOrderRequest): Promise<LpResult> {
    const prior = this.done.get(o.clientOrderId);
    if (prior) return prior;
    const mode = this.opts.mode?.() ?? 'ok';
    if (mode === 'down') throw new Error('sandbox LP is down');
    let r: LpResult;
    if (mode === 'reject') r = { status: 'rejected', reason: 'Sandbox LP rejected the order' };
    else {
      const price = await this.opts.price(o.symbol, o.side);
      r = price ? { status: 'filled', price, ref: `sbx-${o.clientOrderId.slice(0, 8)}` } : { status: 'rejected', reason: 'No price at the LP' };
    }
    this.done.set(o.clientOrderId, r);
    return r;
  }
}

export interface LpRunResult { filled: number; rejected: number; failed: number; retry: number; waiting: number }

export class LpDispatcher {
  constructor(private readonly cfg: {
    query: Query; provider: LiquidityProvider; production: boolean;
    /** Timeout + circuit breaker around each send (e.g. CircuitBreaker from @helogen/accounts). */
    breaker: { call<T>(fn: () => Promise<T>): Promise<T> };
    maxAttempts?: number;
  }) {
    if (cfg.production && !cfg.provider.live) throw new Error(`${cfg.provider.label} cannot run on the production site`);
  }

  /** Sends due LP orders once. Safe to run in several workers at the same time. */
  async run(limit = 20): Promise<LpRunResult> {
    const q = this.cfg.query;
    const out: LpRunResult = { filled: 0, rejected: 0, failed: 0, retry: 0, waiting: 0 };
    const rows = await q(
      `SELECT o.id, o.leg, o.symbol, o.side, o.volume_centilots, o.attempts,
              (SELECT x.status FROM lp_orders x WHERE x.position_id = o.position_id AND x.leg = 'open') AS open_status
       FROM lp_orders o WHERE o.status = 'pending' AND o.next_try_at <= now() ORDER BY o.created_at LIMIT $1`, [limit]);
    for (const r of rows) {
      const id = String(r.id);
      if (r.leg === 'close') {
        if (r.open_status === 'pending') { out.waiting++; continue; } // undo only what the LP has filled
        if (r.open_status !== 'filled') {
          if (await this.finish(id, { status: 'rejected', reason: 'The open order was not filled, so there is nothing to close at the LP.' })) out.rejected++;
          continue;
        }
      }
      let res: LpResult;
      try {
        res = await this.cfg.breaker.call(() => this.cfg.provider.send({ clientOrderId: id, symbol: String(r.symbol), side: r.side as Side, volumeCentilots: Number(r.volume_centilots) }));
        if (res.status === 'filled' && (!DECIMAL.test(res.price) || !REF.test(res.ref))) throw new Error('the LP answered with an unreadable fill');
      } catch (e) {
        const attempts = Number(r.attempts) + 1;
        const msg = (e instanceof Error ? e.message : 'LP call failed').replace(/[^\x20-\x7e]/g, ' ').slice(0, 200);
        if (attempts >= (this.cfg.maxAttempts ?? 8)) {
          if (await this.finish(id, { status: 'failed', reason: msg }, attempts)) out.failed++;
        } else {
          await q(`UPDATE lp_orders SET attempts = $2, last_error = $3, next_try_at = now() + make_interval(secs => $4) WHERE id = $1 AND status = 'pending'`,
            [id, attempts, msg, Math.min(300, 2 ** attempts)]);
          out.retry++;
        }
        continue;
      }
      if (await this.finish(id, res, Number(r.attempts) + 1)) { if (res.status === 'filled') out.filled++; else out.rejected++; }
    }
    return out;
  }

  private async finish(id: string, r: LpResult | { status: 'failed'; reason: string }, attempts?: number): Promise<boolean> {
    const p = this.cfg.provider.id;
    const rows = r.status === 'filled'
      ? await this.cfg.query(`UPDATE lp_orders SET status = 'filled', provider = $2, lp_ref = $3, fill_price = $4, attempts = coalesce($5, attempts), last_error = NULL, done_at = now()
                              WHERE id = $1 AND status = 'pending' RETURNING id`, [id, p, r.ref, r.price, attempts ?? null])
      : await this.cfg.query(`UPDATE lp_orders SET status = $2, provider = $3, last_error = $4, attempts = coalesce($5, attempts), done_at = now()
                              WHERE id = $1 AND status = 'pending' RETURNING id`, [id, r.status, p, r.reason.slice(0, 200), attempts ?? null]);
    return rows.length > 0;
  }
}

/** LP order counts for the staff page, and the latest orders. */
export async function lpOverview(q: Query, limit = 50) {
  const [counts, latest] = await Promise.all([
    q(`SELECT status, count(*)::int AS n, min(created_at) AS oldest FROM lp_orders GROUP BY status`, []),
    q(`SELECT o.id, o.leg, o.symbol, o.side, o.volume_centilots, o.status, o.provider, o.lp_ref, o.fill_price, o.attempts, o.last_error, o.created_at, o.done_at, p.ticket
       FROM lp_orders o JOIN positions p ON p.id = o.position_id ORDER BY o.created_at DESC LIMIT $1`, [limit]),
  ]);
  const by = new Map(counts.map((c) => [String(c.status), { n: Number(c.n), oldest: c.oldest ? new Date(String(c.oldest)) : null }]));
  return {
    pending: by.get('pending')?.n ?? 0, oldestPending: by.get('pending')?.oldest ?? null,
    filled: by.get('filled')?.n ?? 0, rejected: by.get('rejected')?.n ?? 0, failed: by.get('failed')?.n ?? 0,
    latest: latest.map((r) => ({
      id: String(r.id), ticket: String(r.ticket), leg: r.leg as 'open' | 'close', symbol: String(r.symbol), side: r.side as Side, volume: Number(r.volume_centilots),
      status: String(r.status), provider: r.provider ? String(r.provider) : null, lpRef: r.lp_ref ? String(r.lp_ref) : null, fillPrice: r.fill_price ? String(r.fill_price) : null,
      attempts: Number(r.attempts), lastError: r.last_error ? String(r.last_error) : null, createdAt: new Date(String(r.created_at)), doneAt: r.done_at ? new Date(String(r.done_at)) : null,
    })),
  };
}

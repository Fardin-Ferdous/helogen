/**
 * Positions in PostgreSQL. Every change is ONE statement (so `withRetry` may run it again after a SERIALIZABLE
 * race) and locks the trading account row first, so the trades of one account change one at a time.
 * Every customer read and write filters by user_id. Money on REAL accounts moves only through the ledger module
 * (@helogen/money LedgerRepo.closeTradeReal); demo accounts change their demo balance here.
 */
import type { Query } from '@helogen/identity';
import type { Side } from './contract.ts';

export type CloseReason = 'client' | 'stop_loss' | 'take_profit' | 'stop_out' | 'admin';
export interface Position {
  id: string; ticket: string; userId: string; tradingAccountId: string; accountKind: 'real' | 'demo'; currency: string;
  symbol: string; side: Side; volume: number; digits: number; contractSize: number; openPricePoints: number; openQuoteTs: number;
  marginMinor: bigint; openRate: string; stopLossPoints: number | null; takeProfitPoints: number | null; status: 'open' | 'closed';
  openedAt: Date; closePricePoints: number | null; closeRate: string | null; closeReason: CloseReason | null; profitMinor: bigint | null; closedAt: Date | null;
  /** Round-turn commission fixed at open (Step 2). null = opened before that: charged at the account's rate. */
  commissionMinor: bigint | null;
  /** Swap added at each rollover so far (Step 5), negative = charged. Part of the result when the trade closes. */
  swapMinor: bigint;
  /** Spread the customer paid when the trade opened / closed, against the market mid (Step 6). null = before Step 6. */
  spreadOpenMinor: bigint | null;
  spreadCloseMinor: bigint | null;
  /** Staff member whose approved request closed the trade (Step 8 dealing desk). null = not a desk close. */
  closedBy: string | null;
  /** 'b' = Helogen takes the other side; 'a' = copied to the liquidity provider (Step 9). Fixed at open. */
  book: 'a' | 'b';
}
export interface OpenInput {
  userId: string; tradingAccountId: string; accountKind: 'real' | 'demo'; currency: string; symbol: string; side: Side; volume: number;
  digits: number; contractSize: number; openPricePoints: number; openQuoteTs: number; marginMinor: bigint; openRate: string;
  stopLossPoints: number | null; takeProfitPoints: number | null; openKey: string;
  /** Round-turn commission for this trade at today's terms, fixed on the position. */
  commissionMinor?: bigint;
  /** Spread paid on opening, against the market mid (Step 6 broker income). */
  spreadMinor?: bigint;
  /** Open positions the caller valued (sorted ids) and their floating result: the statement refuses if the set changed. */
  seenOpenIds: string[]; floatingMinor: bigint; maxOpen: number;
  /** Real accounts: the house's largest net open volume on this symbol (centilots, all customers). null = no cap. */
  maxNetCentilots?: number | null;
  /** Real accounts: 'a' = copy to the LP (an LP order is written with the trade), 'b' = the house's own risk. Default 'b'. */
  book?: 'a' | 'b';
}
export interface CloseInput { positionId: string; userId: string | null; closeKey: string; closePricePoints: number; closeRate: string; reason: CloseReason; profitMinor: bigint;
  /** The swap the caller counted in profitMinor: the close refuses if a rollover changed it meanwhile. */
  swapMinor?: bigint;
  /** Spread paid on closing, against the market mid; and the commission counted (Step 6 broker income). */
  spreadMinor?: bigint; commissionMinor?: bigint;
  /** Desk close (reason 'admin', Step 8): who asked, and the executed request an admin approved. The database checks both. */
  closedBy?: string; closeRequestId?: string }
export type PendingKind = 'limit' | 'stop';
export type PendingStatus = 'pending' | 'filled' | 'cancelled' | 'failed';
export interface PendingOrder {
  id: string; ticket: string; userId: string; tradingAccountId: string; symbol: string; side: Side; kind: PendingKind; volume: number; digits: number;
  pricePoints: number; stopLossPoints: number | null; takeProfitPoints: number | null; status: PendingStatus; positionId: string | null;
  failureReason: string | null; createdAt: Date; doneAt: Date | null;
}
export interface PlaceInput {
  userId: string; tradingAccountId: string; symbol: string; side: Side; kind: PendingKind; volume: number; digits: number; pricePoints: number;
  stopLossPoints: number | null; takeProfitPoints: number | null; placeKey: string; maxPending: number;
}
const O_COLS = `id, ticket, user_id, trading_account_id, symbol, side, kind, volume_centilots, digits, price_points, stop_loss_points,
  take_profit_points, status, position_id, failure_reason, created_at, done_at`;
const toOrder = (r: Record<string, unknown>): PendingOrder => ({
  id: String(r.id), ticket: String(r.ticket), userId: String(r.user_id), tradingAccountId: String(r.trading_account_id), symbol: String(r.symbol),
  side: r.side as Side, kind: r.kind as PendingKind, volume: Number(r.volume_centilots), digits: Number(r.digits), pricePoints: Number(r.price_points),
  stopLossPoints: r.stop_loss_points === null ? null : Number(r.stop_loss_points), takeProfitPoints: r.take_profit_points === null ? null : Number(r.take_profit_points),
  status: r.status as PendingStatus, positionId: r.position_id ? String(r.position_id) : null, failureReason: r.failure_reason ? String(r.failure_reason) : null,
  createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)), doneAt: r.done_at ? (r.done_at instanceof Date ? r.done_at : new Date(String(r.done_at))) : null,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
const big = (v: unknown) => BigInt(String(v));
const num = (v: unknown) => Number(v);
const numN = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

export const P_COLS = `id, ticket, user_id, trading_account_id, account_kind, currency, symbol, side, volume_centilots, digits, contract_size,
  open_price_points, open_quote_ts, margin_minor, open_rate, stop_loss_points, take_profit_points, status, opened_at,
  close_price_points, close_rate, close_reason, profit_minor, closed_at, commission_minor, swap_minor, spread_open_minor, spread_close_minor, closed_by, book`;
export const toPosition = (r: Record<string, unknown>): Position => ({
  id: String(r.id), ticket: String(r.ticket), userId: String(r.user_id), tradingAccountId: String(r.trading_account_id),
  accountKind: r.account_kind as 'real' | 'demo', currency: String(r.currency), symbol: String(r.symbol), side: r.side as Side,
  volume: num(r.volume_centilots), digits: num(r.digits), contractSize: num(r.contract_size), openPricePoints: num(r.open_price_points),
  openQuoteTs: num(r.open_quote_ts), marginMinor: big(r.margin_minor), openRate: String(r.open_rate), stopLossPoints: numN(r.stop_loss_points),
  takeProfitPoints: numN(r.take_profit_points), status: r.status as 'open' | 'closed', openedAt: date(r.opened_at),
  closePricePoints: numN(r.close_price_points), closeRate: (r.close_rate as string) ?? null, closeReason: (r.close_reason as CloseReason) ?? null,
  profitMinor: r.profit_minor === null || r.profit_minor === undefined ? null : big(r.profit_minor), closedAt: r.closed_at ? date(r.closed_at) : null,
  commissionMinor: r.commission_minor === null || r.commission_minor === undefined ? null : big(r.commission_minor),
  swapMinor: r.swap_minor === null || r.swap_minor === undefined ? 0n : big(r.swap_minor),
  spreadOpenMinor: r.spread_open_minor === null || r.spread_open_minor === undefined ? null : big(r.spread_open_minor),
  spreadCloseMinor: r.spread_close_minor === null || r.spread_close_minor === undefined ? null : big(r.spread_close_minor),
  closedBy: r.closed_by ? String(r.closed_by) : null,
  book: r.book === 'a' ? 'a' : 'b',
});

/** The deal row a closed position becomes (Order history, Performance). Shared with the ledger statement. */
export const DEAL_FROM_POS = `INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points,
    opened_at, closed_at, profit_minor, commission_minor, swap_minor, currency, source)
  SELECT pos.trading_account_id, pos.ticket, pos.symbol, pos.side, pos.volume_centilots, pos.digits, pos.open_price_points, pos.close_price_points,
    pos.opened_at, pos.closed_at, pos.profit_minor, 0, 0, pos.currency, 'helogen' FROM pos`;

export class TradingRepo {
  constructor(private readonly q: Query) {}

  /** Balance the trades of this account run on: the ledger for real accounts, the demo balance for demo ones. */
  async balance(tradingAccountId: string, kind: 'real' | 'demo'): Promise<bigint> {
    const r = kind === 'demo'
      ? (await this.q(`SELECT demo_balance_minor AS b FROM trading_accounts WHERE id = $1`, [tradingAccountId]))[0]
      : (await this.q(`SELECT lb.balance AS b FROM ledger_accounts la JOIN ledger_balances lb ON lb.account_id = la.id WHERE la.trading_account_id = $1 AND la.kind = 'trading'`, [tradingAccountId]))[0];
    return r ? big(r.b ?? 0) : 0n;
  }

  /** Today's equity reading for the Performance page's Equity chart (display only; one row per account per UTC day). */
  async saveEquity(tradingAccountId: string, day: string, equityMinor: bigint, balanceMinor: bigint, currency: string): Promise<void> {
    if (!isUuid(tradingAccountId) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^[A-Z]{3}$/.test(currency)) return;
    await this.q(`INSERT INTO equity_snapshots (trading_account_id, day, equity_minor, balance_minor, currency) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (trading_account_id, day) DO UPDATE SET equity_minor = EXCLUDED.equity_minor, balance_minor = EXCLUDED.balance_minor, updated_at = now()`,
      [tradingAccountId, day, equityMinor.toString(), balanceMinor.toString(), currency]);
  }

  async openPositions(userId: string | null, tradingAccountId: string): Promise<Position[]> {
    if (!isUuid(tradingAccountId)) return [];
    return (await this.q(`SELECT ${P_COLS} FROM positions WHERE trading_account_id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid) AND status = 'open' ORDER BY opened_at, id`,
      [tradingAccountId, userId])).map(toPosition);
  }
  /** System and staff read of one trade by id (no customer filter). Never answer a customer with it. */
  async byId(id: string): Promise<Position | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${P_COLS} FROM positions WHERE id = $1`, [id]))[0];
    return r ? toPosition(r) : null;
  }
  /** Was this trade closed with exactly this close key? */
  async closedWithKey(id: string, closeKey: string): Promise<boolean> {
    return (await this.q(`SELECT 1 FROM positions WHERE id = $1 AND close_key = $2`, [id, closeKey])).length > 0;
  }
  async get(userId: string, id: string): Promise<Position | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${P_COLS} FROM positions WHERE id = $1 AND user_id = $2`, [id, userId]))[0];
    return r ? toPosition(r) : null;
  }
  async closed(userId: string, tradingAccountId: string, limit: number): Promise<Position[]> {
    if (!isUuid(tradingAccountId)) return [];
    return (await this.q(`SELECT ${P_COLS} FROM positions WHERE trading_account_id = $1 AND user_id = $2 AND status = 'closed' ORDER BY closed_at DESC, id LIMIT $3`,
      [tradingAccountId, userId, Math.min(Math.max(limit, 1), 500)])).map(toPosition);
  }
  /** Accounts that have open positions (for the stop-loss / take-profit / stop-out sweep). */
  async accountsWithOpen(limit = 5_000): Promise<{ tradingAccountId: string; userId: string; kind: 'real' | 'demo' }[]> {
    return (await this.q(`SELECT DISTINCT trading_account_id, user_id, account_kind FROM positions WHERE status = 'open' LIMIT $1`, [limit]))
      .map((r) => ({ tradingAccountId: String(r.trading_account_id), userId: String(r.user_id), kind: r.account_kind as 'real' | 'demo' }));
  }

  /**
   * Opens a position in one statement, under the account row lock, only when:
   *  - the account is the owner's, active, and of the stated kind and currency;
   *  - the open positions are exactly the ones the caller valued (else 'changed': value them again);
   *  - fewer than `maxOpen` are open;
   *  - equity after opening covers all margin: balance + floating − used margin − new margin ≥ 0.
   * The same open key again returns the first result (idempotent).
   */
  async open(i: OpenInput): Promise<{ position: Position; created: boolean } | 'not_found' | 'changed' | 'margin' | 'too_many' | 'exposure'> {
    if (!isUuid(i.tradingAccountId)) return 'not_found';
    const prior = (await this.q(`SELECT ${P_COLS} FROM positions WHERE open_key = $1 AND user_id = $2`, [i.openKey, i.userId]))[0];
    if (prior) return { position: toPosition(prior), created: false };
    const balanceSql = i.accountKind === 'demo'
      ? `SELECT demo_balance_minor AS b FROM acct`
      : `SELECT lb.balance AS b FROM ledger_accounts la JOIN ledger_balances lb ON lb.account_id = la.id WHERE la.trading_account_id = $2 AND la.kind = 'trading'`;
    const rows = await this.q(
      `WITH acct AS (
         SELECT id, demo_balance_minor FROM trading_accounts
         WHERE id = $2 AND user_id = $1 AND status = 'active' AND kind = $3 AND currency = $4 FOR UPDATE),
       cur AS (SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) AS ids, count(*) AS n, coalesce(sum(margin_minor), 0) AS used
               FROM positions WHERE trading_account_id = $2 AND status = 'open'),
       bal AS (SELECT coalesce((${balanceSql}), 0) AS b),
       net AS (SELECT coalesce(sum(CASE WHEN side = 'buy' THEN volume_centilots ELSE -volume_centilots END), 0)::bigint AS v
               FROM positions WHERE symbol = $5 AND account_kind = 'real' AND status = 'open' AND book = 'b'),
       house AS (SELECT $20::bigint IS NULL OR $3 <> 'real' OR $23 = 'a'
                     OR abs(net.v + CASE WHEN $6 = 'buy' THEN $7::bigint ELSE -$7::bigint END) <= $20::bigint
                     OR abs(net.v + CASE WHEN $6 = 'buy' THEN $7::bigint ELSE -$7::bigint END) < abs(net.v) AS fine FROM net),
       ok AS (SELECT 1 FROM acct, cur, bal, house
              WHERE house.fine AND cur.ids = $17::uuid[] AND cur.n < $19::int AND bal.b + $18::bigint - cur.used - $12::bigint >= 0),
       ins AS (
         INSERT INTO positions (user_id, trading_account_id, account_kind, currency, symbol, side, volume_centilots, digits, contract_size,
           open_price_points, open_quote_ts, margin_minor, open_rate, stop_loss_points, take_profit_points, open_key, commission_minor, spread_open_minor, book)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::bigint, $13, $14, $15, $16, $21::bigint, $22::bigint, $23 FROM ok
         ON CONFLICT (open_key) DO NOTHING RETURNING ${P_COLS}),
       -- A book (Step 9): the LP order that copies this trade, in the same statement (the worker sends it).
       lp AS (INSERT INTO lp_orders (position_id, leg, symbol, side, volume_centilots) SELECT id, 'open', symbol, side, volume_centilots FROM ins WHERE book = 'a' RETURNING 1)
       SELECT ins.*, (SELECT count(*) FROM acct) AS acct_n, (SELECT ids = $17::uuid[] FROM cur) AS same, (SELECT n FROM cur) AS open_n, (SELECT fine FROM house) AS house_ok
       FROM (SELECT 1) one LEFT JOIN ins ON true`,
      [i.userId, i.tradingAccountId, i.accountKind, i.currency, i.symbol, i.side, i.volume, i.digits, i.contractSize, i.openPricePoints,
        i.openQuoteTs, i.marginMinor.toString(), i.openRate, i.stopLossPoints, i.takeProfitPoints, i.openKey, i.seenOpenIds,
        i.floatingMinor.toString(), i.maxOpen, i.maxNetCentilots ?? null, i.commissionMinor?.toString() ?? null, i.spreadMinor?.toString() ?? null, i.accountKind === 'real' && i.book === 'a' ? 'a' : 'b']);
    const r = rows[0]!;
    if (r.id) return { position: toPosition(r), created: true };
    if (Number(r.acct_n) !== 1) return 'not_found';
    const again = (await this.q(`SELECT ${P_COLS} FROM positions WHERE open_key = $1 AND user_id = $2`, [i.openKey, i.userId]))[0];
    if (again) return { position: toPosition(again), created: false };
    if (r.same !== true && r.same !== 't') return 'changed';
    if (Number(r.open_n) >= i.maxOpen) return 'too_many';
    if (r.house_ok === false || r.house_ok === 'f') return 'exposure';
    return 'margin';
  }

  /** Changes the stop loss and take profit of an open position of this owner. */
  async modify(userId: string, id: string, sl: number | null, tp: number | null): Promise<Position | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`UPDATE positions SET stop_loss_points = $3, take_profit_points = $4 WHERE id = $1 AND user_id = $2 AND status = 'open' RETURNING ${P_COLS}`,
      [id, userId, sl, tp]))[0];
    return r ? toPosition(r) : null;
  }

  /**
   * Closes a DEMO position in one statement: position closed, one deal row, demo balance changed. A loss never takes
   * the demo balance below 0 (it is capped at the balance). Same close key again: nothing happens.
   */
  async closeDemo(c: CloseInput): Promise<Position | null> {
    if (!isUuid(c.positionId)) return null;
    const rows = await this.q(
      `WITH p0 AS (SELECT id, trading_account_id FROM positions WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid) AND status = 'open' AND account_kind = 'demo'),
       acct AS (SELECT ta.id, ta.demo_balance_minor AS b FROM trading_accounts ta JOIN p0 ON p0.trading_account_id = ta.id FOR UPDATE OF ta),
       pos AS (
         UPDATE positions p SET status = 'closed', close_key = $3, close_price_points = $4, close_rate = $5, close_reason = $6,
           profit_minor = greatest($7::bigint, -acct.b), closed_at = now(), spread_close_minor = $9::bigint, closed_by = $10::uuid, close_request_id = $11::uuid
         FROM acct WHERE p.id = $1 AND p.status = 'open' AND ($8::bigint IS NULL OR p.swap_minor = $8::bigint) RETURNING p.*),
       deal AS (${DEAL_FROM_POS} RETURNING id),
       bal AS (UPDATE trading_accounts ta SET demo_balance_minor = ta.demo_balance_minor + pos.profit_minor FROM pos WHERE ta.id = pos.trading_account_id RETURNING ta.id)
       SELECT ${P_COLS.split(',').map((c2) => `pos.${c2.trim()}`).join(', ')} FROM pos`,
      [c.positionId, c.userId, c.closeKey, c.closePricePoints, c.closeRate, c.reason, c.profitMinor.toString(), c.swapMinor?.toString() ?? null, c.spreadMinor?.toString() ?? null, c.closedBy ?? null, c.closeRequestId ?? null]);
    if (rows[0]) return toPosition(rows[0]);
    const again = (await this.q(`SELECT ${P_COLS} FROM positions WHERE close_key = $1 AND id = $2`, [c.closeKey, c.positionId]))[0];
    return again ? toPosition(again) : null;
  }

  /* ---------------- Swap (Step 5) ---------------- */

  /** Notes a rollover the server saw happen (once per day). */
  async noteRollover(day: string): Promise<void> {
    await this.q(`INSERT INTO swap_rollovers (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING`, [day]);
  }
  /** Rollover days from `since` to `until` that the server saw. */
  async rolloverDays(since: string, until: string): Promise<string[]> {
    return (await this.q(`SELECT day::text AS day FROM swap_rollovers WHERE day BETWEEN $1::date AND $2::date ORDER BY day`, [since, until])).map((r) => String(r.day));
  }
  /** Open trades opened before the rollover instant that have no swap row for that day yet. */
  async unswapped(day: string, beforeIso: string, only?: { tradingAccountId: string }, limit = 500): Promise<Position[]> {
    const rows = await this.q(
      `SELECT ${P_COLS} FROM positions p WHERE p.status = 'open' AND p.opened_at < $2::timestamptz AND ($3::uuid IS NULL OR p.trading_account_id = $3::uuid)
         AND NOT EXISTS (SELECT 1 FROM position_swaps s WHERE s.position_id = p.id AND s.day = $1::date)
       ORDER BY p.opened_at LIMIT $4`, [day, beforeIso, only?.tradingAccountId ?? null, limit]);
    return rows.map(toPosition);
  }
  /**
   * Records one rollover on one trade and adds the amount to it, in one statement under the account row lock, only
   * while the trade is open. Running it again for the same day does nothing.
   */
  async chargeSwap(c: { positionId: string; day: string; amountMinor: bigint; nights: number; rateBp: number; reason: 'charged' | 'swap_free' | 'no_rollover' }): Promise<boolean> {
    if (!isUuid(c.positionId)) return false;
    const rows = await this.q(
      `WITH lock AS (SELECT ta.id FROM trading_accounts ta WHERE ta.id = (SELECT trading_account_id FROM positions WHERE id = $1) FOR UPDATE),
       p0 AS (SELECT p.id FROM positions p, lock WHERE p.id = $1 AND p.status = 'open' FOR UPDATE OF p),
       ins AS (INSERT INTO position_swaps (position_id, day, amount_minor, nights, rate_bp, reason)
               SELECT p0.id, $2::date, $3::bigint, $4, $5, $6 FROM p0 ON CONFLICT (position_id, day) DO NOTHING RETURNING position_id, amount_minor),
       upd AS (UPDATE positions p SET swap_minor = p.swap_minor + ins.amount_minor FROM ins WHERE p.id = ins.position_id AND p.status = 'open' AND ins.amount_minor <> 0 RETURNING p.id)
       SELECT (SELECT count(*) FROM ins)::int AS n`,
      [c.positionId, c.day, c.amountMinor.toString(), c.nights, c.rateBp, c.reason]);
    return Number(rows[0]?.n ?? 0) > 0;
  }

  /* ---------------- Pending orders (Buy/Sell Limit and Stop) ---------------- */

  /**
   * Places a pending order in one statement under the account row lock, only on an active account of the owner and
   * while fewer than `maxPending` wait. Same key again returns the first order (idempotent).
   */
  async placePending(i: PlaceInput): Promise<{ order: PendingOrder; created: boolean } | 'not_found' | 'too_many'> {
    if (!isUuid(i.tradingAccountId)) return 'not_found';
    const prior = (await this.q(`SELECT ${O_COLS} FROM pending_orders WHERE place_key = $1 AND user_id = $2`, [i.placeKey, i.userId]))[0];
    if (prior) return { order: toOrder(prior), created: false };
    const rows = await this.q(
      `WITH acct AS (SELECT id FROM trading_accounts WHERE id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE),
            n AS (SELECT count(*)::int AS c FROM pending_orders WHERE trading_account_id = $1 AND status = 'pending'),
            ins AS (INSERT INTO pending_orders (user_id, trading_account_id, symbol, side, kind, volume_centilots, digits, price_points, stop_loss_points, take_profit_points, place_key)
                    SELECT $2, $1, $3, $4, $5, $6, $7, $8, $9, $10, $11 FROM acct, n WHERE n.c < $12
                    ON CONFLICT (place_key) DO NOTHING RETURNING ${O_COLS})
       SELECT (SELECT count(*) FROM acct) AS found, (SELECT c FROM n) AS c, (SELECT row_to_json(ins) FROM ins) AS o`,
      [i.tradingAccountId, i.userId, i.symbol, i.side, i.kind, i.volume, i.digits, i.pricePoints, i.stopLossPoints, i.takeProfitPoints, i.placeKey, i.maxPending]);
    const r = rows[0]!;
    if (r.o) return { order: toOrder(r.o as Record<string, unknown>), created: true };
    const again = (await this.q(`SELECT ${O_COLS} FROM pending_orders WHERE place_key = $1 AND user_id = $2`, [i.placeKey, i.userId]))[0];
    if (again) return { order: toOrder(again), created: false };
    if (Number(r.found) === 0) return 'not_found';
    return 'too_many';
  }
  async pendingOrders(userId: string, tradingAccountId: string, status: 'pending' | 'done', limit = 100): Promise<PendingOrder[]> {
    if (!isUuid(tradingAccountId)) return [];
    const where = status === 'pending' ? `status = 'pending'` : `status <> 'pending'`;
    return (await this.q(`SELECT ${O_COLS} FROM pending_orders WHERE trading_account_id = $1 AND user_id = $2 AND ${where} ORDER BY created_at DESC, id LIMIT $3`,
      [tradingAccountId, userId, Math.min(Math.max(limit, 1), 500)])).map(toOrder);
  }
  async getPending(userId: string, id: string): Promise<PendingOrder | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${O_COLS} FROM pending_orders WHERE id = $1 AND user_id = $2`, [id, userId]))[0];
    return r ? toOrder(r) : null;
  }
  /** New stop loss / take profit on a waiting order of this owner. */
  async modifyPending(userId: string, id: string, sl: number | null, tp: number | null): Promise<PendingOrder | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`UPDATE pending_orders SET stop_loss_points = $3, take_profit_points = $4 WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING ${O_COLS}`, [id, userId, sl, tp]))[0];
    return r ? toOrder(r) : null;
  }
  /** pending -> cancelled (owner only). null when it is not waiting any more. */
  async cancelPending(userId: string, id: string): Promise<PendingOrder | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`UPDATE pending_orders SET status = 'cancelled', done_at = now() WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING ${O_COLS}`, [id, userId]))[0];
    return r ? toOrder(r) : null;
  }
  /** Every waiting order (for the trade worker). */
  async allPending(limit = 10_000): Promise<PendingOrder[]> {
    return (await this.q(`SELECT ${O_COLS} FROM pending_orders WHERE status = 'pending' ORDER BY created_at, id LIMIT $1`, [limit])).map(toOrder);
  }
  /** pending -> filled (with its position) or failed (with a reason). Only from pending; returns false if already done. */
  async finishPending(id: string, done: { status: 'filled'; positionId: string } | { status: 'failed'; reason: string }): Promise<boolean> {
    if (!isUuid(id)) return false;
    const rows = done.status === 'filled'
      ? await this.q(`UPDATE pending_orders SET status = 'filled', position_id = $2, done_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`, [id, done.positionId])
      : await this.q(`UPDATE pending_orders SET status = 'failed', failure_reason = $2, done_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`, [id, done.reason]);
    return rows.length > 0;
  }
}

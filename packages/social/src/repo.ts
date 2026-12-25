/**
 * Strategies and investments: reads, and the strategy rows. All MONEY moves (start, copy, fee, stop) are in
 * packages/money/src/repo.ts — the only code allowed to write the ledger.
 */
import type { Query } from '@helogen/identity';

export interface Strategy {
  id: string; userId: string; tradingAccountId: string; accountNumber: string; name: string; description: string;
  commissionBp: number; minInvestmentMinor: bigint; currency: string; status: 'active' | 'closed'; createdAt: Date;
  equityMinor: bigint; investors: number;
}
export interface Investment {
  id: string; userId: string; strategyId: string; strategyName: string; currency: string; commissionBp: number;
  investedMinor: bigint; hwmMinor: bigint; stopLossMinor: bigint | null; equityMinor: bigint; feesMinor: bigint;
  status: 'active' | 'closed'; closeReason: string | null; startedAt: Date; closedAt: Date | null;
  /** Money sent back to the wallet when the copy stopped (null while it runs). */
  returnedMinor: bigint | null;
}
export interface CopyDealRow { id: string; symbol: string; side: string; sourceVolume: number; volume: number; pnlMinor: bigint; closedAt: Date }
export interface Settlement { periodKey: string; equityMinor: bigint; hwmBefore: bigint; feeMinor: bigint; hwmAfter: bigint; settledAt: Date }

const big = (v: unknown) => BigInt(String(v ?? '0'));
const bigN = (v: unknown) => (v === null || v === undefined ? null : BigInt(String(v)));
const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const dateN = (v: unknown) => (v === null || v === undefined ? null : date(v));

const S_COLS = `s.id, s.user_id, s.trading_account_id, t.number, s.name, s.description, s.commission_bp, s.min_investment_minor::text AS min_inv, s.currency, s.status, s.created_at,
  coalesce((SELECT lb.balance FROM ledger_accounts la JOIN ledger_balances lb ON lb.account_id = la.id WHERE la.trading_account_id = s.trading_account_id), 0)::text AS equity,
  (SELECT count(*) FROM investments i WHERE i.strategy_id = s.id AND i.status = 'active')::int AS investors`;
const toStrategy = (r: Record<string, unknown>): Strategy => ({
  id: String(r.id), userId: String(r.user_id), tradingAccountId: String(r.trading_account_id), accountNumber: String(r.number), name: String(r.name), description: String(r.description ?? ''),
  commissionBp: Number(r.commission_bp), minInvestmentMinor: big(r.min_inv), currency: String(r.currency).trim(), status: r.status as Strategy['status'], createdAt: date(r.created_at),
  equityMinor: big(r.equity), investors: Number(r.investors),
});
const I_COLS = `i.id, i.user_id, i.strategy_id, s.name AS strategy_name, i.currency, i.commission_bp, i.invested_minor::text AS invested, i.hwm_minor::text AS hwm, i.stop_loss_minor::text AS stop_loss,
  b.balance::text AS equity, coalesce((SELECT sum(fee_minor) FROM commission_settlements cs WHERE cs.investment_id = i.id), 0)::text AS fees,
  i.status, i.close_reason, i.started_at, i.closed_at,
  (SELECT (cs.equity_minor - cs.fee_minor)::text FROM commission_settlements cs WHERE cs.investment_id = i.id AND cs.period_key = 'close') AS returned`;
const toInvestment = (r: Record<string, unknown>): Investment => ({
  id: String(r.id), userId: String(r.user_id), strategyId: String(r.strategy_id), strategyName: String(r.strategy_name), currency: String(r.currency).trim(), commissionBp: Number(r.commission_bp),
  investedMinor: big(r.invested), hwmMinor: big(r.hwm), stopLossMinor: bigN(r.stop_loss), equityMinor: big(r.equity), feesMinor: big(r.fees),
  status: r.status as Investment['status'], closeReason: (r.close_reason as string) ?? null, startedAt: date(r.started_at), closedAt: dateN(r.closed_at),
  returnedMinor: bigN(r.returned),
});

export class SocialRepo {
  constructor(private readonly q: Query) {}

  async createStrategy(s: { userId: string; tradingAccountId: string; name: string; description: string; commissionBp: number; minInvestmentMinor: bigint }): Promise<string | 'not_found' | 'name_taken' | 'exists'> {
    try {
      const rows = await this.q(
        `INSERT INTO strategies (user_id, trading_account_id, name, description, commission_bp, min_investment_minor, currency)
         SELECT $1, t.id, $3, $4, $5, $6::bigint, t.currency FROM trading_accounts t
         WHERE t.id = $2 AND t.user_id = $1 AND t.kind = 'real' AND t.status = 'active' RETURNING id`,
        [s.userId, s.tradingAccountId, s.name, s.description, s.commissionBp, s.minInvestmentMinor.toString()]);
      return rows[0] ? String(rows[0].id) : 'not_found';
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      if (/strategies_name_once/.test(m)) return 'name_taken';
      if (/strategies_trading_account_id_key/.test(m)) return 'exists';
      throw e;
    }
  }
  async closeStrategy(userId: string, id: string): Promise<boolean> {
    return (await this.q(`UPDATE strategies SET status = 'closed', closed_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING id`, [id, userId])).length === 1;
  }
  async strategy(id: string): Promise<Strategy | null> {
    const r = (await this.q(`SELECT ${S_COLS} FROM strategies s JOIN trading_accounts t ON t.id = s.trading_account_id WHERE s.id = $1`, [id]))[0];
    return r ? toStrategy(r) : null;
  }
  async strategies(opts: { status?: 'active'; ownerId?: string } = {}): Promise<Strategy[]> {
    const rows = await this.q(
      `SELECT ${S_COLS} FROM strategies s JOIN trading_accounts t ON t.id = s.trading_account_id
       WHERE ($1::text IS NULL OR s.status = $1) AND ($2::uuid IS NULL OR s.user_id = $2::uuid) ORDER BY s.created_at`, [opts.status ?? null, opts.ownerId ?? null]);
    return rows.map(toStrategy);
  }
  /** Net result of every closed deal of these strategies' accounts since `from`, oldest first. */
  async strategyDeals(strategyIds: string[], from: Date): Promise<Map<string, { netMinor: bigint; closedAt: Date }[]>> {
    const out = new Map<string, { netMinor: bigint; closedAt: Date }[]>(strategyIds.map((id) => [id, []]));
    if (!strategyIds.length) return out;
    const rows = await this.q(
      `SELECT s.id AS sid, (d.profit_minor + d.commission_minor + d.swap_minor)::text AS net, d.closed_at
       FROM strategies s JOIN trade_deals d ON d.trading_account_id = s.trading_account_id
       WHERE s.id = ANY($1::uuid[]) AND d.closed_at >= $2 ORDER BY d.closed_at, d.id`, [strategyIds, from.toISOString()]);
    for (const r of rows) out.get(String(r.sid))?.push({ netMinor: big(r.net), closedAt: date(r.closed_at) });
    return out;
  }

  async investment(id: string, userId: string | null): Promise<Investment | null> {
    const r = (await this.q(`SELECT ${I_COLS} FROM investments i JOIN strategies s ON s.id = i.strategy_id JOIN ledger_balances b ON b.account_id = i.ledger_account_id
      WHERE i.id = $1 AND ($2::uuid IS NULL OR i.user_id = $2::uuid)`, [id, userId]))[0];
    return r ? toInvestment(r) : null;
  }
  async investments(userId: string): Promise<Investment[]> {
    const rows = await this.q(`SELECT ${I_COLS} FROM investments i JOIN strategies s ON s.id = i.strategy_id JOIN ledger_balances b ON b.account_id = i.ledger_account_id
      WHERE i.user_id = $1 ORDER BY i.status, i.started_at DESC`, [userId]);
    return rows.map(toInvestment);
  }
  async activeInvestmentIds(): Promise<{ id: string; strategyStatus: string; currency: string; startedAt: Date }[]> {
    const rows = await this.q(`SELECT i.id, s.status AS sstatus, i.currency, i.started_at FROM investments i JOIN strategies s ON s.id = i.strategy_id WHERE i.status = 'active' ORDER BY i.started_at, i.id`, []);
    return rows.map((r) => ({ id: String(r.id), strategyStatus: String(r.sstatus), currency: String(r.currency).trim(), startedAt: date(r.started_at) }));
  }
  async settled(investmentId: string, periodKey: string): Promise<boolean> {
    return (await this.q(`SELECT 1 AS x FROM commission_settlements WHERE investment_id = $1 AND period_key = $2`, [investmentId, periodKey])).length === 1;
  }
  async settlements(investmentId: string): Promise<Settlement[]> {
    const rows = await this.q(`SELECT period_key, equity_minor::text AS eq, hwm_before::text AS hb, fee_minor::text AS fee, hwm_after::text AS ha, settled_at FROM commission_settlements WHERE investment_id = $1 ORDER BY id DESC`, [investmentId]);
    return rows.map((r) => ({ periodKey: String(r.period_key), equityMinor: big(r.eq), hwmBefore: big(r.hb), feeMinor: big(r.fee), hwmAfter: big(r.ha), settledAt: date(r.settled_at) }));
  }
  async copyDeals(investmentId: string, limit = 50): Promise<CopyDealRow[]> {
    const rows = await this.q(
      `SELECT c.id::text AS id, d.symbol, d.side, d.volume_centilots AS sv, c.volume_centilots AS v, c.pnl_minor::text AS pnl, d.closed_at
       FROM copy_deals c JOIN trade_deals d ON d.id = c.source_deal_id WHERE c.investment_id = $1 ORDER BY c.id DESC LIMIT $2`, [investmentId, limit]);
    return rows.map((r) => ({ id: String(r.id), symbol: String(r.symbol), side: String(r.side), sourceVolume: Number(r.sv), volume: Number(r.v), pnlMinor: big(r.pnl), closedAt: date(r.closed_at) }));
  }
  /** Fees earned by a provider across all their strategies, per currency. */
  async feesEarned(providerId: string): Promise<{ currency: string; feeMinor: bigint }[]> {
    const rows = await this.q(`SELECT i.currency, sum(cs.fee_minor)::text AS f FROM commission_settlements cs JOIN investments i ON i.id = cs.investment_id JOIN strategies s ON s.id = i.strategy_id
      WHERE s.user_id = $1 GROUP BY i.currency ORDER BY i.currency`, [providerId]);
    return rows.map((r) => ({ currency: String(r.currency).trim(), feeMinor: big(r.f) }));
  }
  /** Real accounts this user could run a strategy on (active, real, not yet used by a strategy). */
  async eligibleAccounts(userId: string): Promise<{ id: string; number: string; currency: string }[]> {
    const rows = await this.q(`SELECT t.id, t.number, t.currency FROM trading_accounts t WHERE t.user_id = $1 AND t.kind = 'real' AND t.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM strategies s WHERE s.trading_account_id = t.id) ORDER BY t.created_at`, [userId]);
    return rows.map((r) => ({ id: String(r.id), number: String(r.number), currency: String(r.currency).trim() }));
  }
}

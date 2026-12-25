/**
 * Ledger + money storage. PostgreSQL only, on purpose: an in-memory "ledger" would be a second,
 * weaker implementation of the most important rules. The database enforces (migration 0003):
 * append-only, balanced entries, matching currency, no negative customer balance, allowed state
 * changes, unique idempotency keys.
 *
 * Every money change is ONE SQL statement (CTEs): the state change, the journal entry, its postings
 * and the balance update succeed together or not at all. A refused statement changes nothing,
 * so `withRetry` can safely run it again after a SERIALIZABLE race.
 * Every customer read/write filters by user_id.
 */
import type { Query } from '@helogen/identity';

export type LedgerKind = 'wallet' | 'trading' | 'psp_clearing' | 'withdrawal_hold' | 'adjustment' | 'investment' | 'copy_pnl' | 'promo' | 'trading_pnl' | 'fee_income';
export interface LedgerAccount { id: string; code: string; kind: LedgerKind; userId: string | null; tradingAccountId: string | null; currency: string; balanceMinor: bigint }
export type DepositStatus = 'created' | 'pending' | 'confirmed' | 'failed' | 'cancelled';
export type WithdrawalStatus = 'requested' | 'approved' | 'sent' | 'completed' | 'rejected' | 'cancelled';
export interface Deposit { id: string; userId: string; accountId: string; amountMinor: bigint; currency: string; provider: string; method: string; route: string | null; providerRef: string | null; status: DepositStatus; createdAt: Date; confirmedAt: Date | null; failureReason: string | null }
export interface Withdrawal { id: string; userId: string; accountId: string; holdAccountId: string; amountMinor: bigint; currency: string; provider: string; method: string; route: string; providerRef: string | null; status: WithdrawalStatus; approvalsNeeded: number; createdAt: Date; rejectReason: string | null; payoutChannel: string | null; destinationHint: string | null;
  /** Step 13: part of the amount; the customer receives amountMinor - feeMinor. */
  feeMinor: bigint }
export interface Transfer { id: string; userId: string; fromAccountId: string; toAccountId: string; amountMinor: bigint; currency: string; createdAt: Date }
export interface Route { provider: string; method: string; route: string; currency: string; depositedMinor: bigint; withdrawnMinor: bigint }
export interface HistoryRow { type: 'deposit' | 'withdrawal' | 'transfer' | 'copy' | 'reward'; id: string; status: string; amountMinor: bigint; currency: string; accountId: string; toAccountId: string | null; method: string | null; route: string | null; createdAt: Date }
/** statusIn / statusNotIn narrow by raw status (Transaction history groups: processing, done, rejected); none: the
 *  chosen kind has no records of its own yet (refund, rebate, short trade), so nothing is read. */
export interface HistoryFilter { type?: HistoryRow['type']; status?: string; statusIn?: readonly string[]; statusNotIn?: readonly string[]; none?: boolean; from?: Date; to?: Date; accountId?: string; limit?: number }
const STATUS_WORD = /^[a-z_]{3,30}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
const big = (v: unknown) => BigInt(String(v));
const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const dateN = (v: unknown) => (v === null || v === undefined ? null : date(v));
export type WithdrawalLimitHit = 'limit_per_tx' | 'limit_daily' | 'limit_monthly' | 'limit_count';
export type WithdrawalFeeHit = 'fee_changed' | 'fee_too_big';
/** Step 14: the open trades the server valued at live prices, and their floating result in the account's minor units. */
export interface MarginSeen { openIds: readonly string[]; floatingMinor: bigint }
/** Step 14: 'changed' = the open trades changed since they were valued; 'margin' = not enough free margin. */
export type MarginHit = 'changed' | 'margin';
const isCheck = (e: unknown, name: string) => new RegExp(name).test(String((e as Error)?.message ?? e));

/** Balance update for every posting made in CTE `p`. Shared by all money statements. */
const BALANCES = `b AS (
  UPDATE ledger_balances lb SET balance = lb.balance + s.delta, updated_at = now()
  FROM (SELECT account_id, sum(amount) AS delta FROM p GROUP BY account_id) s
  WHERE lb.account_id = s.account_id RETURNING lb.account_id)`;

const toDeposit = (r: Record<string, unknown>): Deposit => ({
  id: String(r.id), userId: String(r.user_id), accountId: String(r.account_id), amountMinor: big(r.amount_minor), currency: String(r.currency),
  provider: String(r.provider), method: String(r.method), route: (r.route as string) ?? null, providerRef: (r.provider_ref as string) ?? null,
  status: r.status as DepositStatus, createdAt: date(r.created_at), confirmedAt: dateN(r.confirmed_at), failureReason: (r.failure_reason as string) ?? null,
});
const toWithdrawal = (r: Record<string, unknown>): Withdrawal => ({
  id: String(r.id), userId: String(r.user_id), accountId: String(r.account_id), holdAccountId: String(r.hold_account_id), amountMinor: big(r.amount_minor), currency: String(r.currency),
  provider: String(r.provider), method: String(r.method), route: String(r.route), providerRef: (r.provider_ref as string) ?? null,
  status: r.status as WithdrawalStatus, approvalsNeeded: Number(r.approvals_needed), createdAt: date(r.created_at), rejectReason: (r.reject_reason as string) ?? null,
  payoutChannel: (r.payout_channel as string) ?? null, destinationHint: (r.destination_hint as string) ?? null, feeMinor: r.fee_minor === undefined || r.fee_minor === null ? 0n : big(r.fee_minor),
});
const D_COLS = 'id, user_id, account_id, amount_minor, currency, provider, method, route, provider_ref, status, created_at, confirmed_at, failure_reason';
const W_COLS = 'id, user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, provider_ref, status, approvals_needed, created_at, reject_reason, payout_channel, destination_hint, fee_minor';

export class LedgerRepo {
  constructor(private readonly q: Query) {}

  /* ---------------- ledger accounts ---------------- */
  private async ensure(code: string, kind: LedgerKind, currency: string, opts: { userId?: string; tradingAccountId?: string; allowNegative?: boolean } = {}): Promise<string> {
    const rows = await this.q(
      `WITH a AS (
         INSERT INTO ledger_accounts (code, kind, user_id, trading_account_id, currency, allow_negative)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id, currency, allow_negative),
       bal AS (INSERT INTO ledger_balances (account_id, currency, allow_negative) SELECT id, currency, allow_negative FROM a RETURNING account_id)
       SELECT id FROM a UNION ALL SELECT id FROM ledger_accounts WHERE code = $1`,
      [code, kind, opts.userId ?? null, opts.tradingAccountId ?? null, currency, opts.allowNegative ?? false]);
    if (rows[0]) return String(rows[0].id);
    // Another request created it at the same moment (any unique rule, the code or one wallet per currency); it is committed now.
    return String((await this.q(`SELECT id FROM ledger_accounts WHERE code = $1`, [code]))[0]!.id);
  }
  ensureWallet(userId: string, currency: string) { return this.ensure(`wallet:${userId}:${currency}`, 'wallet', currency, { userId }); }
  ensureTrading(userId: string, tradingAccountId: string, currency: string) { return this.ensure(`trading:${tradingAccountId}`, 'trading', currency, { userId, tradingAccountId }); }
  ensureClearing(provider: string, currency: string) { return this.ensure(`psp:${provider}:${currency}`, 'psp_clearing', currency, { allowNegative: true }); }
  /** Each customer's own hold account per currency (migration 0015): withdrawals of different customers never write the same row. */
  ensureHold(currency: string, userId: string) { return this.ensure(`hold:${currency}:${userId}`, 'withdrawal_hold', currency); }
  /** Step 13: withdrawal fees earned by the broker. */
  ensureFeeIncome(currency: string) { return this.ensure(`fee_income:${currency}`, 'fee_income', currency); }
  /** Step 13: the fee for a withdrawal of this amount (the database function the withdrawal check uses too). */
  async withdrawalFee(channel: string | null, currency: string, amountMinor: bigint): Promise<{ feeMinor: bigint; scope: string | null }> {
    const r = (await this.q(`SELECT fee::text AS fee, scope FROM withdrawal_fee_for($1, $2, $3::bigint)`, [channel, currency, amountMinor.toString()]))[0]!;
    return { feeMinor: BigInt(String(r.fee)), scope: r.scope === null || r.scope === undefined ? null : String(r.scope) };
  }

  async customerAccounts(userId: string): Promise<LedgerAccount[]> {
    const rows = await this.q(
      `SELECT a.id, a.code, a.kind, a.user_id, a.trading_account_id, a.currency, b.balance
       FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id
       WHERE a.user_id = $1 AND (a.kind = 'wallet' OR EXISTS (SELECT 1 FROM trading_accounts ta WHERE ta.id = a.trading_account_id AND ta.status = 'active')) ORDER BY a.kind DESC, a.created_at`, [userId]);
    return rows.map((r) => ({ id: String(r.id), code: String(r.code), kind: r.kind as LedgerKind, userId: String(r.user_id), tradingAccountId: (r.trading_account_id as string) ?? null, currency: String(r.currency), balanceMinor: big(r.balance) }));
  }
  /** True when the trading account behind this ledger account has open trades (0016). */
  async hasOpenTrades(ledgerAccountId: string): Promise<boolean> {
    if (!isUuid(ledgerAccountId)) return false;
    return (await this.q(`SELECT 1 AS x FROM ledger_accounts a JOIN positions p ON p.trading_account_id = a.trading_account_id AND p.status = 'open' WHERE a.id = $1 LIMIT 1`, [ledgerAccountId])).length === 1;
  }
  async balanceOfTrading(tradingAccountId: string): Promise<bigint> {
    const r = (await this.q(`SELECT b.balance FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.trading_account_id = $1`, [tradingAccountId]))[0];
    return r ? big(r.balance) : 0n;
  }

  /* ---------------- deposits ---------------- */
  /**
   * `cap` (verification limit): all of this customer's deposits that are not failed/cancelled, plus this one,
   * counted in micro-USD with fixed limit rates, must stay within cap. Checked inside the statement (race-proof).
   */
  async createDeposit(d: { userId: string; accountId: string; amountMinor: bigint; currency: string; provider: string; method: string; idempotencyKey: string; cap?: { capMicroUsd: bigint; ratesJson: string } | null }): Promise<Deposit | 'not_found' | 'cap'> {
    if (!isUuid(d.accountId)) return 'not_found';
    const rate = (amount: string, cur: string) => `(${amount} * coalesce(($9::jsonb ->> ${cur})::bigint, 1000000))`;
    const rows = await this.q(
      `INSERT INTO deposits (user_id, account_id, amount_minor, currency, provider, method, idempotency_key)
       SELECT $1, a.id, $3::bigint, a.currency, $5, $6, $7 FROM ledger_accounts a
       WHERE a.id = $2 AND a.user_id = $1 AND a.currency = $4 AND a.kind IN ('wallet', 'trading') AND (a.kind = 'wallet' OR EXISTS (SELECT 1 FROM trading_accounts ta WHERE ta.id = a.trading_account_id AND ta.status = 'active'))
         AND ($8::numeric IS NULL OR
              (SELECT coalesce(sum(${rate('x.amount_minor', 'x.currency')}), 0) FROM deposits x WHERE x.user_id = $1 AND x.status NOT IN ('failed', 'cancelled'))
              + ${rate('$3::bigint', 'a.currency')} <= $8::numeric)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING ${D_COLS}`,
      [d.userId, d.accountId, d.amountMinor.toString(), d.currency, d.provider, d.method, d.idempotencyKey, d.cap ? d.cap.capMicroUsd.toString() : null, d.cap?.ratesJson ?? '{}']);
    if (rows[0]) return toDeposit(rows[0]);
    const again = (await this.q(`SELECT ${D_COLS} FROM deposits WHERE idempotency_key = $1 AND user_id = $2`, [d.idempotencyKey, d.userId]))[0];
    return again ? toDeposit(again) : d.cap ? 'cap' : 'not_found';
  }
  async depositPending(id: string, providerRef: string): Promise<boolean> {
    return (await this.q(`UPDATE deposits SET status = 'pending', provider_ref = $2 WHERE id = $1 AND status = 'created' RETURNING id`, [id, providerRef])).length === 1;
  }
  async getDeposit(userId: string, id: string): Promise<Deposit | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${D_COLS} FROM deposits WHERE id = $1 AND user_id = $2`, [id, userId]))[0];
    return r ? toDeposit(r) : null;
  }
  /** Staff only (no customer filter): the app checks the staff permission first. */
  async depositById(id: string): Promise<Deposit | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${D_COLS} FROM deposits WHERE id = $1`, [id]))[0];
    return r ? toDeposit(r) : null;
  }
  async depositByRef(providerRef: string): Promise<Deposit | null> {
    const r = (await this.q(`SELECT ${D_COLS} FROM deposits WHERE provider_ref = $1`, [providerRef]))[0];
    return r ? toDeposit(r) : null;
  }
  /**
   * pending → confirmed AND credit the account, in one statement. Only if the amount, currency and
   * reference the provider reports match what we expected. Second call: nothing happens.
   */
  /** `payerHash`: hash of the provider's fingerprint of the card/bank/wallet that paid (self-referral checks, Phase 9). */
  async confirmDeposit(id: string, p: { amountMinor: bigint; currency: string; providerRef: string; route: string | null; payerHash?: string | null }): Promise<boolean> {
    const rows = await this.q(
      `WITH d AS (
         UPDATE deposits SET status = 'confirmed', confirmed_at = now(), route = $5, payer_hash = $6
         WHERE id = $1 AND status = 'pending' AND amount_minor = $2::bigint AND currency = $3 AND provider_ref = $4
         RETURNING id, user_id, account_id, amount_minor, currency, provider),
       c AS (SELECT la.id FROM ledger_accounts la JOIN d ON la.code = 'psp:' || d.provider || ':' || d.currency),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'deposit:' || d.id, 'deposit', d.currency, d.id, d.user_id FROM d RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, d.currency, x.amt FROM e, d, LATERAL (VALUES ((SELECT id FROM c), -d.amount_minor), (d.account_id, d.amount_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT id FROM d`,
      [id, p.amountMinor.toString(), p.currency, p.providerRef, p.route, p.payerHash && /^[a-f0-9]{64}$/.test(p.payerHash) ? p.payerHash : null]);
    return rows.length === 1;
  }
  async failDeposit(id: string, reason: string, userId?: string): Promise<boolean> {
    const status = userId ? 'cancelled' : 'failed';
    const rows = await this.q(
      `UPDATE deposits SET status = $2, failure_reason = $3 WHERE id = $1 AND status IN ('created', 'pending') AND ($4::uuid IS NULL OR user_id = $4::uuid) RETURNING id`,
      [id, status, reason.slice(0, 200), userId ?? null]);
    return rows.length === 1;
  }

  /* ---------------- withdrawals ---------------- */
  /** Inserts the withdrawal AND moves the money to the hold account, in one statement. */
  async requestWithdrawal(w: { userId: string; accountId: string; amountMinor: bigint; currency: string; provider: string; method: string; route: string; approvalsNeeded: number; idempotencyKey: string; capToDeposits: boolean;
    /** Step 11: paid by a payout provider of this channel, to this sealed destination (null for cards). */
    payout?: { channel: string; destinationSealed: string | null; destinationHint: string | null };
    /** Step 12: the customer's verification level and the amount in USD cents at the saved rate; the database checks the limits. */
    limits: { kycLevel: string; usdMinor: bigint; rateMicroUsd: bigint };
    /** Step 13: the fee the customer saw (part of the amount); the database works it out again and refuses a different one. */
    fee: { feeMinor: bigint; scope: string | null };
    /** Step 14: for a trading account, the open trades the server valued and their floating result (account minor units). */
    margin?: MarginSeen }): Promise<Withdrawal | 'not_found' | 'insufficient' | 'earnings_short' | WithdrawalLimitHit | WithdrawalFeeHit | MarginHit> {
    if (!isUuid(w.accountId)) return 'not_found';
    try {
      const rows = await this.q(
        `WITH h AS (SELECT id FROM ledger_accounts WHERE code = 'hold:' || $4 || ':' || $1::uuid::text AND kind = 'withdrawal_hold'),
         lk AS (SELECT ta.id FROM trading_accounts ta JOIN ledger_accounts la ON la.trading_account_id = ta.id WHERE la.id = $2 AND la.user_id = $1 FOR UPDATE OF ta),
         w AS (
           INSERT INTO withdrawals (user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, approvals_needed, idempotency_key, status, payout_channel, destination_sealed, destination_hint, kyc_level, usd_minor, limit_rate_micro_usd, fee_minor, fee_scope)
           SELECT $1, a.id, h.id, $3::bigint, a.currency, $5, $6, $7, $8::int, $9, CASE WHEN $8::int = 0 THEN 'approved' ELSE 'requested' END, $11, $12, $13, $14, $15::bigint, $16::bigint, $17::bigint, $18
           FROM ledger_accounts a, h WHERE a.id = $2 AND a.user_id = $1 AND a.currency = $4 AND a.kind IN ('wallet', 'trading') AND (a.kind = 'wallet' OR EXISTS (SELECT 1 FROM trading_accounts ta WHERE ta.id = a.trading_account_id AND ta.status = 'active'))
             -- Free margin (Step 14): the open trades must be exactly the ones the server valued, and with open trades what
             -- is left after the amount, minus any floating loss, must still cover their margin. The trading account row
             -- is locked like for opening and closing trades; the database checks the margin part again (0038).
             AND (a.kind = 'wallet' OR (EXISTS (SELECT 1 FROM lk)
               AND (SELECT coalesce(array_agg(pp.id ORDER BY pp.id), '{}'::uuid[]) FROM positions pp WHERE pp.trading_account_id = a.trading_account_id AND pp.status = 'open')
                 = (SELECT coalesce(array_agg(x ORDER BY x), '{}'::uuid[]) FROM unnest($19::uuid[]) x)
               AND (cardinality($19::uuid[]) = 0 OR
                 (SELECT b.balance FROM ledger_balances b WHERE b.account_id = a.id) - $3::bigint + least($20::bigint, 0)
                 - (SELECT coalesce(sum(pp.margin_minor), 0) FROM positions pp WHERE pp.trading_account_id = a.trading_account_id AND pp.status = 'open') >= 0)))
             -- Card-like routes: at most what came in through this route (checked inside the statement, race-proof).
             AND (NOT $10::boolean OR
                  (SELECT coalesce(sum(d.amount_minor), 0) FROM deposits d WHERE d.user_id = $1 AND d.status = 'confirmed' AND d.route = $7 AND d.currency = $4)
                - (SELECT coalesce(sum(x.amount_minor), 0) FROM withdrawals x WHERE x.user_id = $1 AND x.route = $7 AND x.currency = $4 AND x.status NOT IN ('rejected', 'cancelled'))
                >= $3::bigint)
           ON CONFLICT (idempotency_key) DO NOTHING RETURNING ${W_COLS}),
         e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
               SELECT 'withdrawal:' || w.id || ':hold', 'withdrawal_hold', w.currency, w.id, w.user_id FROM w RETURNING id),
         p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
               SELECT e.id, x.acct, w.currency, x.amt FROM e, w, LATERAL (VALUES (w.account_id, -w.amount_minor), (w.hold_account_id, w.amount_minor)) AS x(acct, amt)
               RETURNING account_id, amount),
         ${BALANCES}
         SELECT * FROM w`,
        [w.userId, w.accountId, w.amountMinor.toString(), w.currency, w.provider, w.method, w.route, w.approvalsNeeded, w.idempotencyKey, w.capToDeposits,
         w.payout?.channel ?? null, w.payout?.destinationSealed ?? null, w.payout?.destinationHint ?? null,
         w.limits.kycLevel, w.limits.usdMinor.toString(), w.limits.rateMicroUsd.toString(), w.fee.feeMinor.toString(), w.fee.scope,
         w.margin?.openIds ?? [], (w.margin?.floatingMinor ?? 0n).toString()]);
      if (rows[0]) return toWithdrawal(rows[0]);
    } catch (e) {
      if (isCheck(e, 'balance_not_negative')) return 'insufficient';
      if (isCheck(e, 'free_margin_short')) return 'margin';
      const hit = /withdrawal_limit_(per_tx|daily|monthly|count)(?![a-z_])/.exec(String((e as Error)?.message ?? ''));
      if (hit) return `limit_${hit[1]}` as WithdrawalLimitHit;
      if (isCheck(e, 'partner_earnings_short')) return 'earnings_short';
      if (isCheck(e, 'withdrawal_fee_changed')) return 'fee_changed';
      if (isCheck(e, 'withdrawal_fee_too_big|withdrawals_fee_below_amount')) return 'fee_too_big';
      throw e;
    }
    const again = (await this.q(`SELECT ${W_COLS} FROM withdrawals WHERE idempotency_key = $1 AND user_id = $2`, [w.idempotencyKey, w.userId]))[0];
    if (again) return toWithdrawal(again);
    return (await this.marginMiss(w.userId, w.accountId, w.amountMinor, w.margin)) ?? 'not_found';
  }

  /**
   * Step 14: why a statement with the free-margin rule wrote nothing, for a trading account of this owner:
   * 'changed' when the open trades are not the ones valued (value them again), 'margin' when free margin is short.
   */
  private async marginMiss(userId: string, accountId: string, amountMinor: bigint, m: MarginSeen | undefined): Promise<MarginHit | null> {
    const r = (await this.q(
      `SELECT (SELECT coalesce(array_agg(pp.id::text ORDER BY pp.id), '{}') FROM positions pp WHERE pp.trading_account_id = a.trading_account_id AND pp.status = 'open') AS ids,
              (SELECT coalesce(sum(pp.margin_minor), 0) FROM positions pp WHERE pp.trading_account_id = a.trading_account_id AND pp.status = 'open') AS used,
              b.balance
       FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.id = $1 AND a.user_id = $2 AND a.kind = 'trading'`, [accountId, userId]))[0];
    if (!r) return null;
    const ids = (Array.isArray(r.ids) ? r.ids.map(String) : []).sort();
    const seen = [...(m?.openIds ?? [])].sort();
    if (ids.length !== seen.length || ids.some((x, i) => x !== seen[i])) return 'changed';
    if (ids.length === 0) return null;
    const floating = m?.floatingMinor ?? 0n;
    return big(r.balance) - amountMinor + (floating < 0n ? floating : 0n) - big(r.used) < 0n ? 'margin' : null;
  }

  /**
   * Step 14: free margin of a trading account at the floating result the server worked out (losses count, profits
   * do not): balance + floating loss - margin of the open trades. Null for an account that is not this owner's.
   */
  async freeMargin(userId: string, accountId: string, floatingMinor: bigint): Promise<bigint | null> {
    if (!isUuid(accountId)) return null;
    const r = (await this.q(
      `SELECT b.balance, (SELECT coalesce(sum(pp.margin_minor), 0) FROM positions pp WHERE pp.trading_account_id = a.trading_account_id AND pp.status = 'open') AS used
       FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.id = $1 AND a.user_id = $2 AND a.kind = 'trading'`, [accountId, userId]))[0];
    if (!r) return null;
    const free = big(r.balance) + (floatingMinor < 0n ? floatingMinor : 0n) - big(r.used);
    return free > 0n ? free : 0n;
  }
  async getWithdrawal(userId: string | null, id: string): Promise<Withdrawal | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${W_COLS} FROM withdrawals WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid)`, [id, userId]))[0];
    return r ? toWithdrawal(r) : null;
  }
  async withdrawalByRef(providerRef: string): Promise<Withdrawal | null> {
    const r = (await this.q(`SELECT ${W_COLS} FROM withdrawals WHERE provider_ref = $1`, [providerRef]))[0];
    return r ? toWithdrawal(r) : null;
  }
  /** Moves the held money back to the customer and closes the withdrawal (cancel by customer or reject by staff). */
  async releaseWithdrawal(id: string, to: 'cancelled' | 'rejected', opts: { userId?: string; reason?: string }): Promise<boolean> {
    const from = to === 'cancelled' ? `('requested')` : `('requested', 'approved', 'sent')`;
    const rows = await this.q(
      `WITH w AS (
         UPDATE withdrawals SET status = $2, reject_reason = $4
         WHERE id = $1 AND status IN ${from} AND ($3::uuid IS NULL OR user_id = $3::uuid)
         RETURNING id, user_id, account_id, hold_account_id, amount_minor, currency),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'withdrawal:' || w.id || ':release', 'withdrawal_release', w.currency, w.id, w.user_id FROM w RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, w.currency, x.amt FROM e, w, LATERAL (VALUES (w.hold_account_id, -w.amount_minor), (w.account_id, w.amount_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT id FROM w`,
      [id, to, opts.userId ?? null, opts.reason?.slice(0, 200) ?? null]);
    return rows.length === 1;
  }
  /** Records one approval. The customer can never approve their own withdrawal. Returns approvals so far. */
  async addApproval(id: string, approverId: string): Promise<number | null> {
    if (!isUuid(id) || !isUuid(approverId)) return null;
    // Approvers must be active staff (database foreign key since Phase 6): anyone else is simply "not found".
    if ((await this.q(`SELECT 1 AS x FROM staff_users WHERE id = $1 AND status = 'active'`, [approverId])).length !== 1) return null;
    const rows = await this.q(
      `WITH ins AS (
         INSERT INTO withdrawal_approvals (withdrawal_id, approver_id)
         SELECT w.id, $2 FROM withdrawals w WHERE w.id = $1 AND w.status = 'requested' AND w.user_id <> $2
         ON CONFLICT DO NOTHING RETURNING 1)
       SELECT (SELECT count(*) FROM withdrawal_approvals WHERE withdrawal_id = $1) + (SELECT count(*) FROM ins) AS n,
              EXISTS (SELECT 1 FROM withdrawals w WHERE w.id = $1 AND w.status = 'requested' AND w.user_id <> $2) AS ok`,
      [id, approverId]);
    return rows[0] && (rows[0].ok === true || rows[0].ok === 't') ? Number(rows[0].n) : null;
  }
  async approveIfEnough(id: string): Promise<boolean> {
    return (await this.q(
      `UPDATE withdrawals w SET status = 'approved' WHERE w.id = $1 AND w.status = 'requested'
       AND (w.approvals_needed = 0 OR EXISTS (SELECT 1 FROM withdrawal_approvals a JOIN staff_users s ON s.id = a.approver_id
              WHERE a.withdrawal_id = w.id AND s.status = 'active' AND 'admin' = ANY (s.roles))) RETURNING id`, [id])).length === 1;
  }
  async withdrawalSent(id: string, providerRef: string): Promise<boolean> {
    return (await this.q(`UPDATE withdrawals SET status = 'sent', provider_ref = $2 WHERE id = $1 AND status = 'approved' RETURNING id`, [id, providerRef])).length === 1;
  }
  /** sent → completed AND move the held money out to the provider, in one statement. */
  /**
   * The provider paid `amountMinor` (the amount after the fee). The hold gives that to the provider's clearing account
   * and the fee (Step 13) to fee_income, in one statement.
   */
  async completeWithdrawal(id: string, p: { amountMinor: bigint; currency: string; providerRef: string; payoutProvider?: string }): Promise<boolean> {
    await this.ensureFeeIncome(p.currency);
    const rows = await this.q(
      `WITH w AS (
         UPDATE withdrawals SET status = 'completed'
         WHERE id = $1 AND status = 'sent' AND amount_minor - fee_minor = $2::bigint AND currency = $3 AND provider_ref = $4
         RETURNING id, user_id, hold_account_id, amount_minor, fee_minor, currency, provider),
       c AS (SELECT la.id FROM ledger_accounts la JOIN w ON la.code = 'psp:' || coalesce($5, w.provider) || ':' || w.currency),
       f AS (SELECT la.id FROM ledger_accounts la JOIN w ON la.code = 'fee_income:' || w.currency),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'withdrawal:' || w.id || ':payout', 'withdrawal_payout', w.currency, w.id, w.user_id FROM w RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, w.currency, x.amt FROM e, w,
               LATERAL (VALUES (w.hold_account_id, -w.amount_minor), ((SELECT id FROM c), w.amount_minor - w.fee_minor), ((SELECT id FROM f), w.fee_minor)) AS x(acct, amt)
             WHERE x.amt <> 0
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT id FROM w`,
      [id, p.amountMinor.toString(), p.currency, p.providerRef, p.payoutProvider ?? null]);
    return rows.length === 1;
  }
  /** Step 20: partner earnings paid so far minus earnings withdrawals not rejected or cancelled (USD cents). */
  async partnerEarningsAvailable(userId: string): Promise<bigint> {
    if (!isUuid(userId)) return 0n;
    return big((await this.q(`SELECT partner_earnings_available($1) AS v`, [userId]))[0]!.v);
  }
  async routes(userId: string): Promise<Route[]> {
    const rows = await this.q(
      `SELECT d.provider, d.method, d.route, d.currency, sum(d.amount_minor) AS deposited,
              coalesce((SELECT sum(w.amount_minor) FROM withdrawals w WHERE w.user_id = $1 AND w.provider = d.provider AND w.route = d.route AND w.currency = d.currency
                        AND w.status NOT IN ('rejected', 'cancelled')), 0) AS withdrawn
       FROM deposits d WHERE d.user_id = $1 AND d.status = 'confirmed' AND d.route IS NOT NULL
       GROUP BY d.provider, d.method, d.route, d.currency ORDER BY d.route`, [userId]);
    return rows.map((r) => ({ provider: String(r.provider), method: String(r.method), route: String(r.route), currency: String(r.currency), depositedMinor: big(r.deposited), withdrawnMinor: big(r.withdrawn) }));
  }

  /* ---------------- transfers ---------------- */
  /** Between two accounts of the SAME owner and currency, one statement. */
  async transfer(t: { userId: string; fromId: string; toId: string; amountMinor: bigint; idempotencyKey: string; margin?: MarginSeen }): Promise<Transfer | 'not_found' | 'insufficient' | MarginHit> {
    if (!isUuid(t.fromId) || !isUuid(t.toId) || t.fromId === t.toId) return 'not_found';
    try {
      const rows = await this.q(
        `WITH lk AS (SELECT ta.id FROM trading_accounts ta JOIN ledger_accounts la ON la.trading_account_id = ta.id WHERE la.id = $2 AND la.user_id = $1 FOR UPDATE OF ta),
         t AS (
           INSERT INTO transfers (user_id, from_account_id, to_account_id, amount_minor, currency, idempotency_key)
           SELECT $1, f.id, o.id, $4::bigint, f.currency, $5 FROM ledger_accounts f, ledger_accounts o
           WHERE f.id = $2 AND o.id = $3 AND f.user_id = $1 AND o.user_id = $1 AND f.currency = o.currency
             AND f.kind IN ('wallet', 'trading') AND o.kind IN ('wallet', 'trading')
             AND (f.kind = 'wallet' OR EXISTS (SELECT 1 FROM trading_accounts ta WHERE ta.id = f.trading_account_id AND ta.status = 'active')) AND (o.kind = 'wallet' OR EXISTS (SELECT 1 FROM trading_accounts ta WHERE ta.id = o.trading_account_id AND ta.status = 'active'))
             -- Free margin (Step 14): the open trades must be exactly the ones the server valued, and with open trades what
             -- is left after the amount, minus any floating loss, must still cover their margin. The trading account row
             -- is locked like for opening and closing trades; the database checks the margin part again (0038).
             AND (f.kind = 'wallet' OR (EXISTS (SELECT 1 FROM lk)
               AND (SELECT coalesce(array_agg(pp.id ORDER BY pp.id), '{}'::uuid[]) FROM positions pp WHERE pp.trading_account_id = f.trading_account_id AND pp.status = 'open')
                 = (SELECT coalesce(array_agg(x ORDER BY x), '{}'::uuid[]) FROM unnest($6::uuid[]) x)
               AND (cardinality($6::uuid[]) = 0 OR
                 (SELECT b.balance FROM ledger_balances b WHERE b.account_id = f.id) - $4::bigint + least($7::bigint, 0)
                 - (SELECT coalesce(sum(pp.margin_minor), 0) FROM positions pp WHERE pp.trading_account_id = f.trading_account_id AND pp.status = 'open') >= 0)))
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id, user_id, from_account_id, to_account_id, amount_minor, currency, created_at),
         e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
               SELECT 'transfer:' || t.id, 'transfer', t.currency, t.id, t.user_id FROM t RETURNING id),
         p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
               SELECT e.id, x.acct, t.currency, x.amt FROM e, t, LATERAL (VALUES (t.from_account_id, -t.amount_minor), (t.to_account_id, t.amount_minor)) AS x(acct, amt)
               RETURNING account_id, amount),
         ${BALANCES}
         SELECT * FROM t`,
        [t.userId, t.fromId, t.toId, t.amountMinor.toString(), t.idempotencyKey, t.margin?.openIds ?? [], (t.margin?.floatingMinor ?? 0n).toString()]);
      const r = rows[0] ?? (await this.q(`SELECT id, user_id, from_account_id, to_account_id, amount_minor, currency, created_at FROM transfers WHERE idempotency_key = $1 AND user_id = $2`, [t.idempotencyKey, t.userId]))[0];
      if (!r) return (await this.marginMiss(t.userId, t.fromId, t.amountMinor, t.margin)) ?? 'not_found';
      return { id: String(r.id), userId: String(r.user_id), fromAccountId: String(r.from_account_id), toAccountId: String(r.to_account_id), amountMinor: big(r.amount_minor), currency: String(r.currency), createdAt: date(r.created_at) };
    } catch (e) {
      if (isCheck(e, 'balance_not_negative')) return 'insufficient';
      if (isCheck(e, 'free_margin_short')) return 'margin';
      throw e;
    }
  }

  /* ---------------- balance adjustments (Phase 6) ---------------- */
  ensureAdjustment(currency: string) { return this.ensure(`adjustment:${currency}`, 'adjustment', currency, { allowNegative: true }); }

  /**
   * Corrects a customer balance (+ or -) against the adjustment account, in one statement.
   * The database only accepts it when the admin-approved request `requestId` is executed,
   * and the key "adj:<requestId>" makes a second run do nothing. A customer can never go below zero.
   */
  async adjust(a: { requestId: string; userId: string; accountId: string; amountMinor: bigint }): Promise<'ok' | 'done' | 'not_found' | 'insufficient'> {
    if (!isUuid(a.requestId) || !isUuid(a.accountId) || !isUuid(a.userId) || a.amountMinor === 0n) return 'not_found';
    const acct = (await this.q(`SELECT currency FROM ledger_accounts WHERE id = $1 AND user_id = $2 AND kind IN ('wallet', 'trading')`, [a.accountId, a.userId]))[0];
    if (!acct) return 'not_found';
    const pool = await this.ensureAdjustment(String(acct.currency));
    try {
      const rows = await this.q(
        `WITH e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
                    VALUES ('adj:' || $1, 'adjustment', $4, $1::uuid, $5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id),
         p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
               SELECT e.id, x.acct, $4, x.amt FROM e, LATERAL (VALUES ($2::uuid, $3::bigint), ($6::uuid, -$3::bigint)) AS x(acct, amt)
               RETURNING account_id, amount),
         ${BALANCES}
         SELECT count(*) AS n FROM e`,
        [a.requestId, a.accountId, a.amountMinor.toString(), String(acct.currency), a.userId, pool]);
      return Number(rows[0]?.n ?? 0) === 1 ? 'ok' : 'done';
    } catch (e) {
      if (isCheck(e, 'balance_not_negative')) return 'insufficient';
      throw e;
    }
  }

  /* ---------------- social (copy) trading (Phase 8) ---------------- */
  /** House account that takes the other side of copied results (until the trading server books them, Phase 12). */
  ensureCopyHouse(currency: string) { return this.ensure(`copy_pnl:${currency}`, 'copy_pnl', currency, { allowNegative: true }); }

  /**
   * Starts copying: investor wallet → a new investment ledger account, and the investment row, in ONE statement.
   * The commission rate is copied from the strategy at this moment. Own strategy, other currency, below the
   * minimum, a second active copy of the same strategy, or too little money → nothing happens.
   */
  async startCopy(c: { investmentId: string; userId: string; strategyId: string; walletId: string; amountMinor: bigint; stopLossMinor: bigint | null; idempotencyKey: string }):
    Promise<{ id: string } | 'not_found' | 'insufficient' | 'exists' | 'below_min'> {
    if (![c.investmentId, c.userId, c.strategyId, c.walletId].every(isUuid) || c.amountMinor <= 0n) return 'not_found';
    const prior = (await this.q(`SELECT id FROM investments WHERE idempotency_key = $1 AND user_id = $2`, [c.idempotencyKey, c.userId]))[0];
    if (prior) return { id: String(prior.id) };
    try {
      const rows = await this.q(
        `WITH s AS (SELECT id, currency, commission_bp, min_investment_minor FROM strategies WHERE id = $2 AND status = 'active' AND user_id <> $1),
         w AS (SELECT a.id FROM ledger_accounts a, s WHERE a.id = $3 AND a.user_id = $1 AND a.kind = 'wallet' AND a.currency = s.currency),
         ok AS (SELECT s.* FROM s, w WHERE $4::bigint >= s.min_investment_minor),
         la AS (INSERT INTO ledger_accounts (code, kind, user_id, currency) SELECT 'investment:' || $6, 'investment', $1, ok.currency FROM ok RETURNING id, currency),
         -- The balance row of the new account is written WITH its opening amount: a row inserted in this statement is not
         -- visible to the shared balance UPDATE below (same snapshot), so it must not rely on it.
         lb AS (INSERT INTO ledger_balances (account_id, currency, allow_negative, balance) SELECT id, currency, false, $4::bigint FROM la RETURNING account_id),
         i AS (INSERT INTO investments (id, user_id, strategy_id, ledger_account_id, currency, commission_bp, invested_minor, hwm_minor, stop_loss_minor, idempotency_key)
               SELECT $6::uuid, $1, ok.id, la.id, ok.currency, ok.commission_bp, $4::bigint, $4::bigint, $5::bigint, $7 FROM ok, la RETURNING id, ledger_account_id, currency),
         e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id) SELECT 'copy_start:' || i.id, 'copy_start', i.currency, i.id, $1 FROM i RETURNING id),
         p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
               SELECT e.id, x.acct, i.currency, x.amt FROM e, i, w, LATERAL (VALUES (w.id, -$4::bigint), (i.ledger_account_id, $4::bigint)) AS x(acct, amt)
               RETURNING account_id, amount),
         ${BALANCES}
         SELECT (SELECT count(*) FROM s) AS s, (SELECT count(*) FROM w) AS w, (SELECT count(*) FROM i) AS i`,
        [c.userId, c.strategyId, c.walletId, c.amountMinor.toString(), c.stopLossMinor === null ? null : c.stopLossMinor.toString(), c.investmentId, c.idempotencyKey]);
      const r = rows[0]!;
      if (Number(r.i) === 1) return { id: c.investmentId };
      return Number(r.s) === 1 && Number(r.w) === 1 ? 'below_min' : 'not_found';
    } catch (e) {
      if (isCheck(e, 'balance_not_negative')) return 'insufficient';
      if (isCheck(e, 'investments_one_active')) return 'exists';
      if (isCheck(e, 'investments_idempotency_key_key')) {
        const again = (await this.q(`SELECT id FROM investments WHERE idempotency_key = $1 AND user_id = $2`, [c.idempotencyKey, c.userId]))[0];
        return again ? { id: String(again.id) } : 'exists';
      }
      throw e;
    }
  }

  /**
   * Copies the NEXT not-yet-copied closed deal of the strategy into one investment, in ONE statement, under a row lock
   * on the investment (deals are applied strictly in closing order, so the result never depends on timing):
   *   copied volume = floor(deal volume × investment equity ÷ strategy equity)   (0 = too small, recorded and skipped)
   *   copied result = deal net result × copied volume ÷ deal volume, cut toward zero; a loss never takes equity below 0.
   * Only deals OPENED after the copy started are copied (and, with `closedBefore`, only those closed before it).
   * Returns null when nothing is left to copy.
   */
  async copyNext(investmentId: string, houseId: string, closedBefore: Date | null = null): Promise<{ dealId: string; volume: number; pnlMinor: bigint; equityAfter: bigint; stopLossMinor: bigint | null } | null> {
    if (!isUuid(investmentId) || !isUuid(houseId)) return null;
    const rows = await this.q(
      `WITH inv AS (
         SELECT i.id, i.user_id, i.ledger_account_id, i.currency, i.started_at, i.strategy_id, i.stop_loss_minor, b.balance
         FROM investments i JOIN ledger_balances b ON b.account_id = i.ledger_account_id
         -- At or below the investor stop-loss (or empty), nothing more is copied: the copy must be stopped first.
         -- Checked here, under the lock, so a second engine can never copy past the stop level.
         WHERE i.id = $1 AND i.status = 'active' AND b.balance > coalesce(i.stop_loss_minor, 0) FOR UPDATE OF i),
       st AS (
         SELECT s.trading_account_id, coalesce((SELECT lb.balance FROM ledger_accounts la JOIN ledger_balances lb ON lb.account_id = la.id WHERE la.trading_account_id = s.trading_account_id), 0) AS seq
         FROM inv JOIN strategies s ON s.id = inv.strategy_id),
       d AS (
         SELECT td.id, td.volume_centilots, (td.profit_minor + td.commission_minor + td.swap_minor) AS net
         FROM trade_deals td, inv, st
         WHERE td.trading_account_id = st.trading_account_id AND td.currency = inv.currency AND td.opened_at >= inv.started_at
           AND ($3::timestamptz IS NULL OR td.closed_at < $3::timestamptz)
           AND NOT EXISTS (SELECT 1 FROM copy_deals c WHERE c.investment_id = inv.id AND c.source_deal_id = td.id)
         ORDER BY td.closed_at, td.id LIMIT 1),
       v AS (
         SELECT d.id, d.net, d.volume_centilots AS dv,
                CASE WHEN st.seq > 0 AND inv.balance > 0 THEN least(floor(d.volume_centilots::numeric * inv.balance / st.seq), 100000)::integer ELSE 0 END AS vol
         FROM d, inv, st),
       res AS (
         SELECT v.*, CASE WHEN v.vol = 0 THEN 0::bigint ELSE greatest(trunc(v.net::numeric * v.vol / v.dv)::bigint, -inv.balance) END AS amt FROM v, inv),
       c AS (
         INSERT INTO copy_deals (investment_id, source_deal_id, volume_centilots, pnl_minor, equity_before, strategy_equity)
         SELECT inv.id, res.id, res.vol, res.amt, inv.balance, st.seq FROM inv, res, st
         ON CONFLICT (investment_id, source_deal_id) DO NOTHING RETURNING id, source_deal_id, volume_centilots, pnl_minor),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'copy_deal:' || c.id, 'copy_pnl', inv.currency, inv.id, inv.user_id FROM c, inv WHERE c.pnl_minor <> 0 RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, inv.currency, x.amt FROM e, c, inv, LATERAL (VALUES (inv.ledger_account_id, c.pnl_minor), ($2::uuid, -c.pnl_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT c.source_deal_id, c.volume_centilots, c.pnl_minor, inv.balance + c.pnl_minor AS equity_after, inv.stop_loss_minor FROM c, inv`,
      [investmentId, houseId, closedBefore ? closedBefore.toISOString() : null]);
    const r = rows[0];
    if (!r) return null;
    return { dealId: String(r.source_deal_id), volume: Number(r.volume_centilots), pnlMinor: big(r.pnl_minor), equityAfter: big(r.equity_after), stopLossMinor: r.stop_loss_minor === null || r.stop_loss_minor === undefined ? null : big(r.stop_loss_minor) };
  }

  /**
   * Charges the provider's performance fee for one period, in ONE statement: fee = floor((equity − HWM) × rate),
   * only when equity is above the high-water mark; the HWM then moves up to the equity after the fee.
   * A period is settled once (the settlement row is unique); a second run does nothing.
   */
  async settleCopy(investmentId: string, periodKey: string): Promise<{ feeMinor: bigint; hwmAfter: bigint } | 'done' | 'not_found'> {
    if (!isUuid(investmentId) || !/^\d{4}-W\d{2}$/.test(periodKey)) return 'not_found';
    const rows = await this.q(
      `WITH inv AS (
         SELECT i.id, i.user_id, i.ledger_account_id, i.currency, i.commission_bp, i.hwm_minor, b.balance, pw.id AS provider_wallet
         FROM investments i JOIN ledger_balances b ON b.account_id = i.ledger_account_id
           JOIN strategies s ON s.id = i.strategy_id
           JOIN ledger_accounts pw ON pw.code = 'wallet:' || s.user_id || ':' || i.currency
         WHERE i.id = $1 AND i.status = 'active' FOR UPDATE OF i),
       f AS (SELECT inv.*, CASE WHEN inv.balance > inv.hwm_minor THEN floor((inv.balance - inv.hwm_minor)::numeric * inv.commission_bp / 10000)::bigint ELSE 0::bigint END AS fee FROM inv),
       s AS (INSERT INTO commission_settlements (investment_id, period_key, equity_minor, hwm_before, fee_minor, hwm_after)
             SELECT f.id, $2, f.balance, f.hwm_minor, f.fee, greatest(f.hwm_minor, f.balance - f.fee) FROM f
             ON CONFLICT (investment_id, period_key) DO NOTHING RETURNING investment_id, fee_minor, hwm_after),
       u AS (UPDATE investments SET hwm_minor = s.hwm_after FROM s WHERE investments.id = s.investment_id AND s.hwm_after > investments.hwm_minor RETURNING investments.id),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'copy_fee:' || f.id || ':' || $2, 'copy_fee', f.currency, f.id, f.user_id FROM s, f WHERE s.fee_minor > 0 RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, f.currency, x.amt FROM e, s, f, LATERAL (VALUES (f.ledger_account_id, -s.fee_minor), (f.provider_wallet, s.fee_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT (SELECT count(*) FROM inv) AS found, s.fee_minor, s.hwm_after FROM (SELECT 1) one LEFT JOIN s ON true`,
      [investmentId, periodKey]);
    const r = rows[0]!;
    if (Number(r.found) === 0) return 'not_found';
    if (r.fee_minor === null || r.fee_minor === undefined) return 'done';
    return { feeMinor: big(r.fee_minor), hwmAfter: big(r.hwm_after) };
  }

  /**
   * Stops copying, in ONE statement: the final fee (on profit above the HWM) goes to the provider, the rest back to the
   * investor's wallet, and the investment closes. `userId` limits it to the investor's own investment (null = engine).
   */
  async stopCopy(investmentId: string, userId: string | null, reason: 'investor' | 'stop_loss' | 'strategy_closed' | 'empty'): Promise<{ feeMinor: bigint; returnedMinor: bigint } | 'not_found'> {
    if (!isUuid(investmentId) || (userId !== null && !isUuid(userId))) return 'not_found';
    const rows = await this.q(
      `WITH inv AS (
         SELECT i.id, i.user_id, i.ledger_account_id, i.currency, i.commission_bp, i.hwm_minor, b.balance, pw.id AS provider_wallet, iw.id AS investor_wallet
         FROM investments i JOIN ledger_balances b ON b.account_id = i.ledger_account_id
           JOIN strategies s ON s.id = i.strategy_id
           JOIN ledger_accounts pw ON pw.code = 'wallet:' || s.user_id || ':' || i.currency
           JOIN ledger_accounts iw ON iw.code = 'wallet:' || i.user_id || ':' || i.currency
         WHERE i.id = $1 AND i.status = 'active' AND ($2::uuid IS NULL OR i.user_id = $2::uuid) FOR UPDATE OF i),
       f AS (SELECT inv.*, CASE WHEN inv.balance > inv.hwm_minor THEN floor((inv.balance - inv.hwm_minor)::numeric * inv.commission_bp / 10000)::bigint ELSE 0::bigint END AS fee FROM inv),
       s AS (INSERT INTO commission_settlements (investment_id, period_key, equity_minor, hwm_before, fee_minor, hwm_after)
             SELECT f.id, 'close', f.balance, f.hwm_minor, f.fee, greatest(f.hwm_minor, f.balance - f.fee) FROM f RETURNING investment_id, fee_minor, hwm_after),
       u AS (UPDATE investments SET status = 'closed', closed_at = now(), close_reason = $3, hwm_minor = greatest(investments.hwm_minor, s.hwm_after)
             FROM s WHERE investments.id = s.investment_id RETURNING investments.id),
       ef AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
              SELECT 'copy_fee:' || f.id || ':close', 'copy_fee', f.currency, f.id, f.user_id FROM f, u WHERE f.fee > 0 RETURNING id),
       es AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
              SELECT 'copy_stop:' || f.id, 'copy_stop', f.currency, f.id, f.user_id FROM f, u WHERE f.balance - f.fee > 0 RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT ef.id, x.acct, f.currency, x.amt FROM ef, f, LATERAL (VALUES (f.ledger_account_id, -f.fee), (f.provider_wallet, f.fee)) AS x(acct, amt)
             UNION ALL
             SELECT es.id, x.acct, f.currency, x.amt FROM es, f, LATERAL (VALUES (f.ledger_account_id, -(f.balance - f.fee)), (f.investor_wallet, f.balance - f.fee)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT f.fee, f.balance - f.fee AS returned FROM f, u`,
      [investmentId, userId, reason]);
    const r = rows[0];
    return r ? { feeMinor: big(r.fee), returnedMinor: big(r.returned) } : 'not_found';
  }

  /* ---------------- web terminal trades (Phase 10 step 6, migration 0016) ---------------- */
  /** House account that takes the other side of trade results on real accounts. May go negative. */
  ensureTradingPnl(currency: string) { return this.ensure(`trading_pnl:${currency}`, 'trading_pnl', currency, { allowNegative: true }); }

  /**
   * Closes a REAL position in ONE statement: position open → closed, one trade_deals row, and the result moved between
   * the customer's trading account and the house account (journal kind 'trade_pnl'). A loss is capped at the account
   * balance (negative balance protection). `userId` null = the system (stop loss, take profit, stop-out).
   * The same close key again does nothing. Returns the closed position's id and final result, or null.
   */
  async closeTradeReal(c: { positionId: string; userId: string | null; closeKey: string; closePricePoints: number; closeRate: string; reason: string; profitMinor: bigint; swapMinor?: bigint; spreadMinor?: bigint; commissionMinor?: bigint; closedBy?: string; closeRequestId?: string }):
    Promise<{ id: string; profitMinor: bigint } | null> {
    if (!isUuid(c.positionId) || (c.userId !== null && !isUuid(c.userId))) return null;
    if ((c.closedBy !== undefined && !isUuid(c.closedBy)) || (c.closeRequestId !== undefined && !isUuid(c.closeRequestId))) return null;
    const rows = await this.q(
      `WITH p0 AS (SELECT id, trading_account_id, currency FROM positions
                   WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid) AND status = 'open' AND account_kind = 'real'),
       lock AS (SELECT ta.id FROM trading_accounts ta JOIN p0 ON p0.trading_account_id = ta.id FOR UPDATE OF ta),
       acct AS (SELECT la.id AS acct, lb.balance AS b FROM p0 JOIN ledger_accounts la ON la.trading_account_id = p0.trading_account_id AND la.kind = 'trading'
                JOIN ledger_balances lb ON lb.account_id = la.id),
       house AS (SELECT la.id FROM p0 JOIN ledger_accounts la ON la.code = 'trading_pnl:' || p0.currency),
       pos AS (
         UPDATE positions p SET status = 'closed', close_key = $3, close_price_points = $4, close_rate = $5, close_reason = $6,
           profit_minor = greatest($7::bigint, -acct.b), closed_at = now(), spread_close_minor = $9::bigint, closed_by = $11::uuid, close_request_id = $12::uuid
         FROM acct, lock, house WHERE p.id = $1 AND p.status = 'open' AND ($8::bigint IS NULL OR p.swap_minor = $8::bigint) RETURNING p.*),
       deal AS (INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points,
                  opened_at, closed_at, profit_minor, commission_minor, swap_minor, currency, source)
                SELECT trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points,
                  opened_at, closed_at, profit_minor, 0, 0, currency, 'helogen' FROM pos RETURNING id),
       -- A book (Step 9): the LP order that undoes the copy at the liquidity provider, same statement as the close.
       lpc AS (INSERT INTO lp_orders (position_id, leg, symbol, side, volume_centilots)
               SELECT pos.id, 'close', pos.symbol, CASE WHEN pos.side = 'buy' THEN 'sell' ELSE 'buy' END, pos.volume_centilots FROM pos
               WHERE pos.book = 'a' ON CONFLICT (position_id, leg) DO NOTHING RETURNING 1),
       -- Broker income (Step 6): spread both sides, the commission, the swap the customer paid; same statement as the close.
       inc AS (INSERT INTO broker_income (position_id, kind, currency, amount_minor)
               SELECT pos.id, x.k, pos.currency, x.a FROM pos,
                 LATERAL (VALUES ('spread', coalesce(pos.spread_open_minor, 0) + coalesce($9::bigint, 0)),
                                 ('commission', coalesce(pos.commission_minor, $10::bigint, 0)),
                                 ('swap', -pos.swap_minor)) AS x(k, a)
               WHERE x.a <> 0 ON CONFLICT (position_id, kind) DO NOTHING RETURNING 1),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'trade:' || pos.id, 'trade_pnl', pos.currency, pos.id, pos.user_id FROM pos WHERE pos.profit_minor <> 0 RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, pos.currency, x.amt FROM e, pos, acct, house,
               LATERAL (VALUES (acct.acct, pos.profit_minor), (house.id, -pos.profit_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT pos.id, pos.profit_minor FROM pos`,
      [c.positionId, c.userId, c.closeKey, c.closePricePoints, c.closeRate, c.reason, c.profitMinor.toString(), c.swapMinor?.toString() ?? null, c.spreadMinor?.toString() ?? null, c.commissionMinor?.toString() ?? null, c.closedBy ?? null, c.closeRequestId ?? null]);
    if (rows[0]) return { id: String(rows[0].id), profitMinor: big(rows[0].profit_minor) };
    const again = (await this.q(`SELECT id, profit_minor FROM positions WHERE close_key = $1 AND id = $2`, [c.closeKey, c.positionId]))[0];
    return again ? { id: String(again.id), profitMinor: big(again.profit_minor) } : null;
  }

  /* ---------------- referral rewards and partner commission (Phase 9) ---------------- */
  /** House account that pays rewards and partner commission (the marketing budget). May go negative. */
  ensurePromo(currency: string) { return this.ensure(`promo:${currency}`, 'promo', currency, { allowNegative: true }); }

  /**
   * Pays ONE held referral reward into the referrer's wallet, in one statement: only when it is still held, its
   * 30-day hold is over, and no self-referral signal (other than "same network", which staff already reviewed) exists.
   * The status change and the money move together; running it twice pays once. The referrer's wallet must exist.
   */
  async payReferralReward(referralId: string): Promise<{ amountMinor: bigint; currency: string } | null> {
    if (!isUuid(referralId)) return null;
    const rows = await this.q(
      `WITH rf AS (
         UPDATE referrals SET status = 'paid', paid_at = now(), updated_at = now()
         WHERE id = $1 AND status = 'held' AND kind = 'friend' AND release_at <= now()
           AND NOT EXISTS (SELECT 1 FROM referral_signals s WHERE s.referral_id = referrals.id AND s.signal <> 'same_network')
         RETURNING id, referrer_id, reward_minor, currency),
       w AS (SELECT la.id FROM ledger_accounts la JOIN rf ON la.code = 'wallet:' || rf.referrer_id || ':' || rf.currency),
       h AS (SELECT la.id FROM ledger_accounts la JOIN rf ON la.code = 'promo:' || rf.currency),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'referral:' || rf.id, 'referral_reward', rf.currency, rf.id, rf.referrer_id FROM rf RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, rf.currency, x.amt FROM e, rf, LATERAL (VALUES ((SELECT id FROM h), -rf.reward_minor), ((SELECT id FROM w), rf.reward_minor)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT reward_minor, currency FROM rf`, [referralId]);
    const r = rows[0];
    return r ? { amountMinor: big(r.reward_minor), currency: String(r.currency) } : null;
  }

  /**
   * Pays every released (30-day hold over) commission of one active partner into their USD wallet, in one
   * statement. Rows go held → paid only once (row lock); an empty batch writes nothing.
   */
  async payPartnerCommission(partnerId: string): Promise<{ amountMinor: bigint; count: number } | null> {
    if (!isUuid(partnerId)) return null;
    const rows = await this.q(
      `WITH c1 AS (
         UPDATE partner_commissions SET status = 'paid', paid_at = now()
         WHERE partner_id = $1 AND status = 'held' AND release_at <= now()
           AND EXISTS (SELECT 1 FROM partners pa WHERE pa.user_id = $1 AND pa.status = 'active')
         RETURNING amount_minor),
       c2 AS (
         UPDATE partner_cpa SET status = 'paid', paid_at = now()
         WHERE partner_id = $1 AND status = 'held' AND release_at <= now()
           AND EXISTS (SELECT 1 FROM partners pa WHERE pa.user_id = $1 AND pa.status = 'active')
         RETURNING amount_minor),
       c AS (SELECT amount_minor FROM c1 UNION ALL SELECT amount_minor FROM c2),
       t AS (SELECT sum(amount_minor) AS total, count(*) AS n FROM c HAVING sum(amount_minor) > 0),
       w AS (SELECT id FROM ledger_accounts WHERE code = 'wallet:' || $1 || ':USD'),
       h AS (SELECT id FROM ledger_accounts WHERE code = 'promo:USD'),
       k AS (SELECT gen_random_uuid() AS id),
       e AS (INSERT INTO journal_entries (idempotency_key, kind, currency, ref_id, user_id)
             SELECT 'partner:' || k.id, 'partner_commission', 'USD', k.id, $1::uuid FROM t, k RETURNING id),
       p AS (INSERT INTO postings (entry_id, account_id, currency, amount)
             SELECT e.id, x.acct, 'USD', x.amt FROM e, t, LATERAL (VALUES ((SELECT id FROM h), -t.total), ((SELECT id FROM w), t.total)) AS x(acct, amt)
             RETURNING account_id, amount),
       ${BALANCES}
       SELECT (SELECT coalesce(sum(amount_minor), 0) FROM c) AS total, (SELECT count(*) FROM c) AS n`, [partnerId]);
    const r = rows[0];
    return r && Number(r.n) > 0 ? { amountMinor: big(r.total), count: Number(r.n) } : null;
  }

  /* ---------------- webhooks ---------------- */
  async eventSeen(provider: string, eventId: string): Promise<boolean> {
    return (await this.q(`SELECT 1 AS seen FROM webhook_events WHERE provider = $1 AND event_id = $2`, [provider, eventId.slice(0, 200)])).length === 1;
  }
  /** Records an event AFTER it was applied. True the first time; false for a replay. */
  async firstTimeEvent(provider: string, eventId: string): Promise<boolean> {
    return (await this.q(`INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`, [provider, eventId.slice(0, 200)])).length === 1;
  }

  /* ---------------- history ---------------- */
  async history(userId: string, f: HistoryFilter = {}): Promise<HistoryRow[]> {
    if (f.none) return [];
    const list = (v: readonly string[] | undefined) => (v && v.length ? v.filter((x) => STATUS_WORD.test(x)).slice(0, 20) : null);
    const rows = await this.q(
      `SELECT * FROM (
         SELECT 'deposit' AS type, id, status, amount_minor, currency, account_id, NULL::uuid AS to_account_id, method, route, created_at FROM deposits WHERE user_id = $1
         UNION ALL
         SELECT 'withdrawal', id, status, amount_minor, currency, account_id, NULL::uuid, method, route, created_at FROM withdrawals WHERE user_id = $1
         UNION ALL
         SELECT 'transfer', id, status, amount_minor, currency, from_account_id, to_account_id, NULL, NULL, created_at FROM transfers WHERE user_id = $1
         UNION ALL
         -- Copy trading (Phase 8): money from the wallet into a copy (−), back at stop (+), fees received as a provider (+).
         SELECT 'copy', e.ref_id, e.kind, p.amount, p.currency, p.account_id, NULL, NULL, NULL, e.created_at
         FROM postings p JOIN journal_entries e ON e.id = p.entry_id JOIN ledger_accounts a ON a.id = p.account_id
         WHERE a.user_id = $1 AND a.kind = 'wallet' AND e.kind IN ('copy_start', 'copy_stop', 'copy_fee')
         UNION ALL
         -- Invite rewards and partner commission (Phase 9): always money in.
         SELECT 'reward', e.ref_id, e.kind, p.amount, p.currency, p.account_id, NULL, NULL, NULL, e.created_at
         FROM postings p JOIN journal_entries e ON e.id = p.entry_id JOIN ledger_accounts a ON a.id = p.account_id
         WHERE a.user_id = $1 AND a.kind = 'wallet' AND e.kind IN ('referral_reward', 'partner_commission')
       ) h
       WHERE ($2::text IS NULL OR type = $2) AND ($3::text IS NULL OR status = $3)
         AND ($8::text[] IS NULL OR status = ANY($8::text[])) AND ($9::text[] IS NULL OR NOT (status = ANY($9::text[])))
         AND ($4::timestamptz IS NULL OR created_at >= $4) AND ($5::timestamptz IS NULL OR created_at < $5)
         AND ($6::uuid IS NULL OR account_id = $6::uuid OR to_account_id = $6::uuid)
       ORDER BY created_at DESC, id LIMIT $7`,
      [userId, f.type ?? null, f.status ?? null, f.from ?? null, f.to ?? null, f.accountId && isUuid(f.accountId) ? f.accountId : null, Math.min(Math.max(f.limit ?? 100, 1), 5000), list(f.statusIn), list(f.statusNotIn)]);
    return rows.map((r) => ({
      type: r.type as HistoryRow['type'], id: String(r.id), status: String(r.status), amountMinor: big(r.amount_minor), currency: String(r.currency),
      accountId: String(r.account_id), toAccountId: (r.to_account_id as string) ?? null, method: (r.method as string) ?? null, route: (r.route as string) ?? null, createdAt: date(r.created_at),
    }));
  }

  /* ---------------- reconciliation ---------------- */
  async reconcile(): Promise<{ problems: string[]; totals: Record<string, string> }> {
    const problems: string[] = [];
    const cached = await this.q(
      `SELECT a.code, b.balance, coalesce(p.s, 0) AS posted FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id
       LEFT JOIN (SELECT account_id, sum(amount) AS s FROM postings GROUP BY account_id) p ON p.account_id = b.account_id
       WHERE b.balance <> coalesce(p.s, 0)`, []);
    for (const r of cached) problems.push(`balance mismatch on ${r.code}: cached ${r.balance}, postings ${r.posted}`);
    for (const r of await this.q(`SELECT entry_id, sum(amount) AS s FROM postings GROUP BY entry_id HAVING sum(amount) <> 0`, [])) problems.push(`entry ${r.entry_id} does not balance (${r.s})`);
    for (const r of await this.q(`SELECT currency, sum(amount) AS s FROM postings GROUP BY currency HAVING sum(amount) <> 0`, [])) problems.push(`currency ${r.currency} does not net to zero (${r.s})`);
    for (const r of await this.q(`SELECT a.code, b.balance FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id WHERE NOT b.allow_negative AND b.balance < 0`, [])) problems.push(`negative balance on ${r.code}`);
    for (const r of await this.q(
      `SELECT d.id FROM deposits d LEFT JOIN journal_entries e ON e.idempotency_key = 'deposit:' || d.id
       WHERE (d.status = 'confirmed') <> (e.id IS NOT NULL)`, [])) problems.push(`deposit ${r.id} and its ledger entry disagree`);
    for (const r of await this.q(
      // Each hold account holds exactly the open withdrawals that use it (migration 0015).
      `SELECT h.code, b.balance, coalesce(w.s, 0) AS open FROM ledger_accounts h JOIN ledger_balances b ON b.account_id = h.id
       LEFT JOIN (SELECT hold_account_id, sum(amount_minor) AS s FROM withdrawals WHERE status IN ('requested', 'approved', 'sent') GROUP BY hold_account_id) w ON w.hold_account_id = h.id
       WHERE h.kind = 'withdrawal_hold' AND b.balance <> coalesce(w.s, 0)`, [])) problems.push(`hold ${r.code}: holds ${r.balance}, open withdrawals ${r.open}`);
    // Phase 9: every paid reward has exactly its entry; paid commission equals what partner entries paid.
    for (const r of await this.q(
      `SELECT r.id FROM referrals r LEFT JOIN journal_entries e ON e.idempotency_key = 'referral:' || r.id
       WHERE (r.status = 'paid') <> (e.id IS NOT NULL)`, [])) problems.push(`referral ${r.id} and its ledger entry disagree`);
    for (const r of await this.q(
      `SELECT u.id, coalesce(c.s, 0) AS rows, coalesce(p.s, 0) AS paid FROM (SELECT DISTINCT partner_id AS id FROM partner_commissions) u
       LEFT JOIN (SELECT partner_id, sum(amount_minor) AS s FROM partner_commissions WHERE status = 'paid' GROUP BY partner_id) c ON c.partner_id = u.id
       LEFT JOIN (SELECT e.user_id, sum(p.amount) AS s FROM journal_entries e JOIN postings p ON p.entry_id = e.id JOIN ledger_accounts a ON a.id = p.account_id
                  WHERE e.kind = 'partner_commission' AND a.kind = 'wallet' GROUP BY e.user_id) p ON p.user_id = u.id
       WHERE coalesce(c.s, 0) <> coalesce(p.s, 0)`, [])) problems.push(`partner ${r.id}: commission rows ${r.rows}, paid ${r.paid}`);
    const totals: Record<string, string> = {};
    for (const r of await this.q(`SELECT a.currency, sum(b.balance) AS s FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id WHERE a.kind IN ('wallet', 'trading') GROUP BY a.currency`, [])) totals[String(r.currency)] = String(r.s);
    return { problems, totals };
  }
}

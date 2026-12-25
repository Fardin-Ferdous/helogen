/**
 * Business KPIs (Step 23): read-only counts over a UTC day range, each with the previous period of the same length.
 *  - Customers: sign-ups, of them email confirmed, identity approved, first-time depositors, active traders (closed
 *    real-account trades), all active customers now.
 *  - Money (per currency): confirmed deposits, completed withdrawals, net, and withdrawals waiting now.
 *  - Trading: real lots and trades closed, real trades open now, broker income booked (USD), partner cost written.
 * No customer is named; only counts and sums.
 */
import type { Query } from '@helogen/identity';
import { previousRange, type DayRange } from './range.ts';

export interface Counts {
  signups: number; emailConfirmed: number; idApproved: number; firstDepositors: number; activeTraders: number;
  realCentilots: number; realTrades: number; brokerIncomeUsdMinor: bigint; partnerCostUsdMinor: bigint;
}
export interface MoneyLine { currency: string; depositCount: number; depositMinor: bigint; withdrawalCount: number; withdrawalMinor: bigint; netMinor: bigint; prevDepositMinor: bigint; prevWithdrawalMinor: bigint }
export interface Kpis {
  range: DayRange; previous: DayRange; current: Counts; before: Counts;
  money: MoneyLine[]; daily: { day: string; signups: number; firstDepositors: number }[]; now: { customers: number; openRealTrades: number; waitingWithdrawals: { currency: string; count: number; amountMinor: bigint }[] };
}

const big = (v: unknown) => BigInt(String(v ?? 0));

async function counts(q: Query, r: DayRange): Promise<Counts> {
  const row = (await q(
    `WITH b AS (SELECT $1::date AS f, $2::date + 1 AS t)
     SELECT
       (SELECT count(*) FROM users u, b WHERE u.created_at >= b.f AND u.created_at < b.t) AS signups,
       (SELECT count(*) FROM users u, b WHERE u.created_at >= b.f AND u.created_at < b.t AND u.email_verified_at IS NOT NULL) AS email_confirmed,
       (SELECT count(DISTINCT s.user_id) FROM kyc_submissions s, b WHERE s.kind = 'identity' AND s.status = 'approved' AND s.decided_at >= b.f AND s.decided_at < b.t
          AND NOT EXISTS (SELECT 1 FROM kyc_submissions e WHERE e.user_id = s.user_id AND e.kind = 'identity' AND e.status = 'approved' AND e.decided_at < b.f)) AS id_approved,
       (SELECT count(*) FROM (SELECT d.user_id, min(d.confirmed_at) AS first FROM deposits d WHERE d.status = 'confirmed' GROUP BY d.user_id) x, b WHERE x.first >= b.f AND x.first < b.t) AS ftd,
       (SELECT count(DISTINCT ta.user_id) FROM trade_deals td JOIN trading_accounts ta ON ta.id = td.trading_account_id AND ta.kind = 'real', b WHERE td.closed_at >= b.f AND td.closed_at < b.t) AS traders,
       (SELECT coalesce(sum(td.volume_centilots), 0) FROM trade_deals td JOIN trading_accounts ta ON ta.id = td.trading_account_id AND ta.kind = 'real', b WHERE td.closed_at >= b.f AND td.closed_at < b.t) AS centilots,
       (SELECT count(*) FROM trade_deals td JOIN trading_accounts ta ON ta.id = td.trading_account_id AND ta.kind = 'real', b WHERE td.closed_at >= b.f AND td.closed_at < b.t) AS trades,
       (SELECT coalesce(sum(bi.amount_minor), 0) FROM broker_income bi, b WHERE bi.currency = 'USD' AND bi.booked_at >= b.f AND bi.booked_at < b.t) AS income,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c, b WHERE c.status <> 'blocked' AND c.created_at >= b.f AND c.created_at < b.t)
         + (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x, b WHERE x.status <> 'blocked' AND x.created_at >= b.f AND x.created_at < b.t) AS partner_cost`,
    [r.from, r.to]))[0]!;
  return {
    signups: Number(row.signups), emailConfirmed: Number(row.email_confirmed), idApproved: Number(row.id_approved), firstDepositors: Number(row.ftd),
    activeTraders: Number(row.traders), realCentilots: Number(row.centilots), realTrades: Number(row.trades), brokerIncomeUsdMinor: big(row.income), partnerCostUsdMinor: big(row.partner_cost),
  };
}

export async function kpis(q: Query, range: DayRange): Promise<Kpis> {
  const previous = previousRange(range);
  const [current, before, money, now, daily] = await Promise.all([
    counts(q, range),
    counts(q, previous),
    q(`WITH cur AS (SELECT $1::date AS f, $2::date + 1 AS t), prev AS (SELECT $3::date AS f, $4::date + 1 AS t),
            cs AS (SELECT DISTINCT currency FROM deposits WHERE status = 'confirmed' UNION SELECT DISTINCT currency FROM withdrawals WHERE status = 'completed')
       SELECT cs.currency,
         (SELECT count(*) FROM deposits d, cur WHERE d.currency = cs.currency AND d.status = 'confirmed' AND d.confirmed_at >= cur.f AND d.confirmed_at < cur.t) AS dep_n,
         (SELECT coalesce(sum(d.amount_minor), 0) FROM deposits d, cur WHERE d.currency = cs.currency AND d.status = 'confirmed' AND d.confirmed_at >= cur.f AND d.confirmed_at < cur.t) AS dep,
         (SELECT count(*) FROM withdrawals w, cur WHERE w.currency = cs.currency AND w.status = 'completed' AND w.updated_at >= cur.f AND w.updated_at < cur.t) AS wd_n,
         (SELECT coalesce(sum(w.amount_minor), 0) FROM withdrawals w, cur WHERE w.currency = cs.currency AND w.status = 'completed' AND w.updated_at >= cur.f AND w.updated_at < cur.t) AS wd,
         (SELECT coalesce(sum(d.amount_minor), 0) FROM deposits d, prev WHERE d.currency = cs.currency AND d.status = 'confirmed' AND d.confirmed_at >= prev.f AND d.confirmed_at < prev.t) AS pdep,
         (SELECT coalesce(sum(w.amount_minor), 0) FROM withdrawals w, prev WHERE w.currency = cs.currency AND w.status = 'completed' AND w.updated_at >= prev.f AND w.updated_at < prev.t) AS pwd
       FROM cs ORDER BY cs.currency`, [range.from, range.to, previous.from, previous.to]),
    q(`SELECT (SELECT count(*) FROM users WHERE status = 'active') AS customers,
              (SELECT count(*) FROM positions WHERE status = 'open' AND account_kind = 'real') AS open_real,
              (SELECT coalesce(json_agg(json_build_object('currency', currency, 'count', n, 'amount', amt::text) ORDER BY currency), '[]'::json)
                 FROM (SELECT currency, count(*) AS n, sum(amount_minor) AS amt FROM withdrawals WHERE status IN ('requested', 'approved', 'sent') GROUP BY currency) w) AS waiting`, []),
    q(`SELECT day, sum(s)::int AS s, sum(f)::int AS f FROM (
         SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, 1 AS s, 0 AS f FROM users WHERE created_at >= $1::date AND created_at < $2::date + 1
         UNION ALL
         SELECT to_char(first AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 0, 1 FROM (SELECT min(confirmed_at) AS first FROM deposits WHERE status = 'confirmed' GROUP BY user_id) x WHERE first >= $1::date AND first < $2::date + 1
       ) d GROUP BY day ORDER BY day`, [range.from, range.to]),
  ]);
  const n = now[0]!;
  const waiting = (typeof n.waiting === 'string' ? JSON.parse(n.waiting) : n.waiting) as { currency: string; count: number; amount: string }[];
  return {
    range, previous, current, before,
    daily: daily.map((d) => ({ day: String(d.day), signups: Number(d.s), firstDepositors: Number(d.f) })),
    money: money.map((r) => ({ currency: String(r.currency), depositCount: Number(r.dep_n), depositMinor: big(r.dep), withdrawalCount: Number(r.wd_n), withdrawalMinor: big(r.wd),
      netMinor: big(r.dep) - big(r.wd), prevDepositMinor: big(r.pdep), prevWithdrawalMinor: big(r.pwd) })),
    now: { customers: Number(n.customers), openRealTrades: Number(n.open_real), waitingWithdrawals: waiting.map((w) => ({ currency: w.currency, count: Number(w.count), amountMinor: BigInt(w.amount) })) },
  };
}

/** Change against the previous period, as a whole percent; null when there was nothing before. */
export function change(cur: number | bigint, prev: number | bigint): number | null {
  const c = Number(cur), p = Number(prev);
  if (p === 0) return null;
  return Math.round(((c - p) / Math.abs(p)) * 100);
}
/** Share of a part in a whole, as a whole percent; null for an empty whole. */
export function share(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

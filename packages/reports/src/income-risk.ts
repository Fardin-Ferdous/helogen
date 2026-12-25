/**
 * Income and risk (Step 24): read only, real accounts only, over a UTC day range.
 *  Income per account currency: spread, commission and swap booked on trades closed in the range; withdrawal fees on
 *  withdrawals paid in the range; the house trading result (minus the customers' results, which already include what
 *  they paid); partner cost (commissions and CPA written in the range, USD); net = house result + fees − partner cost.
 *  Customers: how many won or lost overall in the range, and by how much.
 *  Per day: trading income and house result, for charts.
 *  Risk now: open B-book volume per symbol (customers' buys minus sells; the house holds the opposite), A-book volume
 *  covered at the LP, and how much of the open B-book volume sits with the largest one and five accounts.
 * No customer is named; only counts and sums.
 */
import type { Query } from '@helogen/identity';
import type { DayRange } from './range.ts';

export interface IncomeLine {
  currency: string; trades: number; centilots: number;
  spreadMinor: bigint; commissionMinor: bigint; swapMinor: bigint; tradingIncomeMinor: bigint;
  customerResultMinor: bigint; houseResultMinor: bigint; withdrawalFeesMinor: bigint; partnerCostMinor: bigint; netMinor: bigint;
  winners: number; winnersMinor: bigint; losers: number; losersMinor: bigint;
}
export interface DayLine { day: string; currency: string; tradingIncomeMinor: bigint; houseResultMinor: bigint }
export interface RiskSymbol { symbol: string; trades: number; buyCentilots: number; sellCentilots: number; netCentilots: number; aBookCentilots: number }
export interface IncomeRisk {
  range: DayRange; lines: IncomeLine[]; days: DayLine[];
  risk: { openTrades: number; openAccounts: number; bBookCentilots: number; largestShareBp: number; top5ShareBp: number; symbols: RiskSymbol[] };
}

const big = (v: unknown) => BigInt(String(v ?? 0));
const blank = (currency: string): IncomeLine => ({
  currency, trades: 0, centilots: 0, spreadMinor: 0n, commissionMinor: 0n, swapMinor: 0n, tradingIncomeMinor: 0n, customerResultMinor: 0n, houseResultMinor: 0n,
  withdrawalFeesMinor: 0n, partnerCostMinor: 0n, netMinor: 0n, winners: 0, winnersMinor: 0n, losers: 0, losersMinor: 0n,
});

export async function incomeRisk(q: Query, r: DayRange): Promise<IncomeRisk> {
  const p = [r.from, r.to];
  const B = `$1::date AND p.closed_at < $2::date + 1`;
  const [trades, income, fees, partner, people, days, open, accounts] = await Promise.all([
    q(`SELECT p.currency, count(*)::int AS n, sum(p.volume_centilots)::int AS vol, sum(p.profit_minor)::text AS cust
       FROM positions p WHERE p.account_kind = 'real' AND p.status = 'closed' AND p.closed_at >= ${B} GROUP BY p.currency`, p),
    q(`SELECT p.currency, bi.kind, sum(bi.amount_minor)::text AS amount FROM broker_income bi JOIN positions p ON p.id = bi.position_id
       WHERE p.account_kind = 'real' AND p.closed_at >= ${B} GROUP BY p.currency, bi.kind`, p),
    q(`SELECT w.currency, sum(w.fee_minor)::text AS fee FROM withdrawals w
       WHERE w.status = 'completed' AND w.updated_at >= $1::date AND w.updated_at < $2::date + 1 GROUP BY w.currency`, p),
    q(`SELECT (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.status <> 'blocked' AND c.created_at >= $1::date AND c.created_at < $2::date + 1)
            + (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x WHERE x.status <> 'blocked' AND x.created_at >= $1::date AND x.created_at < $2::date + 1) AS cost`, p),
    q(`SELECT currency, count(*) FILTER (WHERE res > 0)::int AS win_n, coalesce(sum(res) FILTER (WHERE res > 0), 0)::text AS win,
              count(*) FILTER (WHERE res < 0)::int AS lose_n, coalesce(sum(res) FILTER (WHERE res < 0), 0)::text AS lose
       FROM (SELECT p.currency, p.user_id, sum(p.profit_minor) AS res FROM positions p
             WHERE p.account_kind = 'real' AND p.status = 'closed' AND p.closed_at >= ${B} GROUP BY p.currency, p.user_id) x GROUP BY currency`, p),
    q(`SELECT day, currency, sum(inc)::text AS income, (-sum(profit_minor))::text AS house
       FROM (SELECT to_char(p.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, p.currency, p.profit_minor,
                    (SELECT coalesce(sum(bi.amount_minor), 0) FROM broker_income bi WHERE bi.position_id = p.id) AS inc
             FROM positions p WHERE p.account_kind = 'real' AND p.status = 'closed' AND p.closed_at >= ${B}) x
       GROUP BY day, currency ORDER BY day, currency`, p),
    q(`SELECT symbol, count(*)::int AS n,
              coalesce(sum(volume_centilots) FILTER (WHERE book = 'b' AND side = 'buy'), 0)::int AS buy,
              coalesce(sum(volume_centilots) FILTER (WHERE book = 'b' AND side = 'sell'), 0)::int AS sell,
              coalesce(sum(volume_centilots) FILTER (WHERE book = 'a'), 0)::int AS abook
       FROM positions WHERE account_kind = 'real' AND status = 'open' GROUP BY symbol`, []),
    q(`SELECT trading_account_id, sum(volume_centilots)::int AS vol FROM positions
       WHERE account_kind = 'real' AND status = 'open' AND book = 'b' GROUP BY trading_account_id ORDER BY vol DESC`, []),
  ]);
  const by = new Map<string, IncomeLine>();
  const line = (c: unknown) => { const k = String(c).trim(); let l = by.get(k); if (!l) { l = blank(k); by.set(k, l); } return l; };
  for (const t of trades) { const l = line(t.currency); l.trades = Number(t.n); l.centilots = Number(t.vol); l.customerResultMinor = big(t.cust); l.houseResultMinor = -big(t.cust); }
  for (const i of income) {
    const l = line(i.currency), a = big(i.amount);
    if (i.kind === 'spread') l.spreadMinor += a; else if (i.kind === 'commission') l.commissionMinor += a; else l.swapMinor += a;
    l.tradingIncomeMinor += a;
  }
  for (const f of fees) line(f.currency).withdrawalFeesMinor = big(f.fee);
  const cost = big(partner[0]?.cost);
  if (cost > 0n) line('USD').partnerCostMinor = cost;
  for (const x of people) { const l = line(x.currency); l.winners = Number(x.win_n); l.winnersMinor = big(x.win); l.losers = Number(x.lose_n); l.losersMinor = big(x.lose); }
  for (const l of by.values()) l.netMinor = l.houseResultMinor + l.withdrawalFeesMinor - l.partnerCostMinor;

  const vols = accounts.map((a) => Number(a.vol));
  const total = vols.reduce((s, v) => s + v, 0);
  const bp = (v: number) => (total > 0 ? Math.round((v * 10_000) / total) : 0);
  const symbols = open.map((o) => ({ symbol: String(o.symbol), trades: Number(o.n), buyCentilots: Number(o.buy), sellCentilots: Number(o.sell), netCentilots: Number(o.buy) - Number(o.sell), aBookCentilots: Number(o.abook) }))
    .sort((a, b) => Math.abs(b.netCentilots) - Math.abs(a.netCentilots) || a.symbol.localeCompare(b.symbol));
  return {
    range: r,
    lines: [...by.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    days: days.map((d) => ({ day: String(d.day), currency: String(d.currency).trim(), tradingIncomeMinor: big(d.income), houseResultMinor: big(d.house) })),
    risk: {
      openTrades: symbols.reduce((s, x) => s + x.trades, 0), openAccounts: vols.length, bBookCentilots: total,
      largestShareBp: bp(vols[0] ?? 0), top5ShareBp: bp(vols.slice(0, 5).reduce((s, v) => s + v, 0)), symbols,
    },
  };
}

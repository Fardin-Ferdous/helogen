/**
 * Broker income (platform brief Step 6): what the house earned on REAL trades closed in a period, by currency and by
 * symbol: spread (both sides, against the market mid), commission and swap, from broker_income rows written in the
 * same statement as each close. Next to it, the house's whole trading result from the trades (−Σ customer results)
 * and the same number read from the ledger (postings to trading_pnl:<currency> for those trades). The two must match;
 * the report says so when they do not. Read only.
 */
import type { Query } from '@helogen/identity';

export interface IncomeLine {
  currency: string; symbol: string | null; trades: number; volumeCentilots: bigint;
  spreadMinor: bigint; commissionMinor: bigint; swapMinor: bigint; incomeMinor: bigint;
  /** −Σ the customers' results: the house's trading result (income above plus the customers' gross trading result). */
  houseResultMinor: bigint;
}
export interface IncomeReport {
  from: Date; to: Date;
  totals: (IncomeLine & { ledgerHouseMinor: bigint; matches: boolean })[];
  bySymbol: IncomeLine[];
}

const big = (v: unknown) => BigInt(String(v ?? '0'));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-01".."2026-12-31" (UTC days, both included) → [from, to). Bad or missing → the last 30 days. Max 400 days. */
export function incomeRange(fromRaw: unknown, toRaw: unknown, now = Date.now()): { from: Date; to: Date } {
  const today = new Date(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
  const parse = (v: unknown) => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? Date.parse(`${v}T00:00:00Z`) : null);
  let to = (parse(toRaw) ?? today) + 86_400_000;
  let from = parse(fromRaw) ?? to - 30 * 86_400_000;
  if (from >= to) from = to - 86_400_000;
  if (to - from > 400 * 86_400_000) from = to - 400 * 86_400_000;
  if (to > today + 86_400_000) to = today + 86_400_000;
  return { from: new Date(from), to: new Date(to) };
}

export async function brokerIncome(q: Query, from: Date, to: Date): Promise<IncomeReport> {
  const range = [from.toISOString(), to.toISOString()];
  const [trades, income, ledger] = await Promise.all([
    q(`SELECT currency, symbol, count(*)::int AS n, sum(volume_centilots)::text AS vol, (-sum(profit_minor))::text AS house
       FROM positions WHERE account_kind = 'real' AND status = 'closed' AND closed_at >= $1 AND closed_at < $2
       GROUP BY currency, symbol ORDER BY currency, symbol`, range),
    q(`SELECT p.currency, p.symbol, bi.kind, sum(bi.amount_minor)::text AS amount
       FROM broker_income bi JOIN positions p ON p.id = bi.position_id
       WHERE p.closed_at >= $1 AND p.closed_at < $2 GROUP BY p.currency, p.symbol, bi.kind`, range),
    q(`SELECT la.currency, sum(po.amount)::text AS amount
       FROM positions p JOIN journal_entries e ON e.kind = 'trade_pnl' AND e.ref_id = p.id
       JOIN postings po ON po.entry_id = e.id JOIN ledger_accounts la ON la.id = po.account_id AND la.kind = 'trading_pnl'
       WHERE p.account_kind = 'real' AND p.status = 'closed' AND p.closed_at >= $1 AND p.closed_at < $2 GROUP BY la.currency`, range),
  ]);
  const key = (c: unknown, s: unknown) => `${String(c).trim()}|${String(s)}`;
  const lines = new Map<string, IncomeLine>();
  for (const r of trades) {
    lines.set(key(r.currency, r.symbol), {
      currency: String(r.currency).trim(), symbol: String(r.symbol), trades: Number(r.n), volumeCentilots: big(r.vol),
      spreadMinor: 0n, commissionMinor: 0n, swapMinor: 0n, incomeMinor: 0n, houseResultMinor: big(r.house),
    });
  }
  for (const r of income) {
    const l = lines.get(key(r.currency, r.symbol));
    if (!l) continue;
    const a = big(r.amount);
    if (r.kind === 'spread') l.spreadMinor += a; else if (r.kind === 'commission') l.commissionMinor += a; else l.swapMinor += a;
    l.incomeMinor += a;
  }
  const bySymbol = [...lines.values()];
  const totalsMap = new Map<string, IncomeLine>();
  for (const l of bySymbol) {
    const t = totalsMap.get(l.currency) ?? { currency: l.currency, symbol: null, trades: 0, volumeCentilots: 0n, spreadMinor: 0n, commissionMinor: 0n, swapMinor: 0n, incomeMinor: 0n, houseResultMinor: 0n };
    t.trades += l.trades; t.volumeCentilots += l.volumeCentilots; t.spreadMinor += l.spreadMinor; t.commissionMinor += l.commissionMinor;
    t.swapMinor += l.swapMinor; t.incomeMinor += l.incomeMinor; t.houseResultMinor += l.houseResultMinor;
    totalsMap.set(l.currency, t);
  }
  const ledgerBy = new Map(ledger.map((r) => [String(r.currency).trim(), big(r.amount)]));
  const totals = [...totalsMap.values()].map((t) => {
    const ledgerHouseMinor = ledgerBy.get(t.currency) ?? 0n;
    return { ...t, ledgerHouseMinor, matches: ledgerHouseMinor === t.houseResultMinor };
  });
  return { from, to, totals, bySymbol: bySymbol.sort((a, b) => (b.incomeMinor > a.incomeMinor ? 1 : b.incomeMinor < a.incomeMinor ? -1 : 0)) };
}

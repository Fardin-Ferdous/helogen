/**
 * Performance: summary, result over time (equity curve), daily profit/loss, order history, benefits.
 *
 *  - Only the signed-in customer's own accounts, checked in SQL (JOIN on user_id) on every query.
 *  - Money stays bigint minor units end to end; sums are done by PostgreSQL in numeric and read as text.
 *  - Different currencies are never added together: one currency at a time.
 *  - Filters come from the address bar and are checked here; unknown values fall back to defaults.
 */
import { isUuid } from '@helogen/accounts';
import type { Query } from '@helogen/identity';

export const PERIODS = { '1d': 1, '7d': 7, '30d': 30, '90d': 90, '365d': 365 } as const;
/** How the charts group the days (owner 2026-12-13: daily, weekly, monthly, yearly). */
export const GROUP_BY = ['day', 'week', 'month', 'year'] as const;
export type GroupBy = (typeof GROUP_BY)[number];
/** The grouping a period starts with when none is asked. */
export const DEFAULT_BY: Record<Period, GroupBy> = { '1d': 'day', '7d': 'day', '30d': 'day', '90d': 'week', '365d': 'month' };
export type Period = keyof typeof PERIODS;
export const ORDERS_PAGE = 50;
export const CSV_MAX_ROWS = 10_000;

export interface PerfAccount { id: string; number: string; kind: 'real' | 'demo'; typeId: string; currency: string; status: string; nickname: string }
export interface Deal {
  id: string; accountId: string; ticket: string; symbol: string; side: 'buy' | 'sell'; volumeCentilots: number; digits: number;
  openPricePoints: bigint; closePricePoints: bigint; openedAt: Date; closedAt: Date;
  profitMinor: bigint; commissionMinor: bigint; swapMinor: bigint; swapSavedMinor: bigint; currency: string;
}
export interface Summary {
  deals: number; wins: number; losses: number; netMinor: bigint; grossProfitMinor: bigint; grossLossMinor: bigint;
  commissionMinor: bigint; swapMinor: bigint; swapSavedMinor: bigint; volumeCentilots: bigint; bestMinor: bigint | null; worstMinor: bigint | null;
  noCommissionDeals: number;
}
export interface DayRow { day: string; netMinor: bigint; deals: number; volumeCentilots?: bigint }
export interface Scope { userId: string; accountIds: string[]; currency: string; from: Date; to: Date; symbol: string | null }

/** Net result of one deal: profit + commission (≤ 0) + swap. */
export const netOf = (d: Pick<Deal, 'profitMinor' | 'commissionMinor' | 'swapMinor'>) => d.profitMinor + d.commissionMinor + d.swapMinor;

/** The same summary as the database computes, in plain code (used by tests to check the SQL exactly). */
export function summarise(deals: readonly Deal[]): Summary {
  const s: Summary = { deals: 0, wins: 0, losses: 0, netMinor: 0n, grossProfitMinor: 0n, grossLossMinor: 0n, commissionMinor: 0n, swapMinor: 0n, swapSavedMinor: 0n, volumeCentilots: 0n, bestMinor: null, worstMinor: null, noCommissionDeals: 0 };
  for (const d of deals) {
    const n = netOf(d);
    s.deals++;
    if (n > 0n) { s.wins++; s.grossProfitMinor += n; } else if (n < 0n) { s.losses++; s.grossLossMinor += n; }
    s.netMinor += n; s.commissionMinor += d.commissionMinor; s.swapMinor += d.swapMinor; s.swapSavedMinor += d.swapSavedMinor;
    s.volumeCentilots += BigInt(d.volumeCentilots);
    if (d.commissionMinor === 0n) s.noCommissionDeals++;
    s.bestMinor = s.bestMinor === null || n > s.bestMinor ? n : s.bestMinor;
    s.worstMinor = s.worstMinor === null || n < s.worstMinor ? n : s.worstMinor;
  }
  return s;
}

/** Win rate in basis points (5000 = 50.00 %), rounded down. Deals that broke even count as neither. */
export function winRateBp(s: Pick<Summary, 'wins' | 'deals'>): number {
  return s.deals ? Math.floor((s.wins * 10_000) / s.deals) : 0;
}
/** "12.34" lots from 1234 centilots. */
export function lots(centilots: bigint | number): string {
  const v = BigInt(centilots);
  return `${v / 100n}.${(v % 100n).toString().padStart(2, '0')}`;
}
/** Running total of daily results: the "result over time" curve, starting from zero at the start of the period. */
export function curve(days: readonly DayRow[]): { day: string; valueMinor: bigint }[] {
  let acc = 0n;
  return days.map((d) => ({ day: d.day, valueMinor: (acc += d.netMinor) }));
}
/** Every day of the period, with zero for days without trades (so the chart's time axis is honest). */
export function fillDays(days: readonly DayRow[], from: Date, to: Date): DayRow[] {
  const map = new Map(days.map((d) => [d.day, d]));
  const out: DayRow[] = [];
  for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t < to.getTime(); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push(map.get(day) ?? { day, netMinor: 0n, deals: 0, volumeCentilots: 0n });
  }
  return out;
}

/** The first day (YYYY-MM-DD, UTC) of the week (Monday), month or year a day belongs to. */
export function bucketOf(day: string, by: GroupBy): string {
  if (by === 'day' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  if (by === 'month') return `${day.slice(0, 7)}-01`;
  if (by === 'year') return `${day.slice(0, 4)}-01-01`;
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return new Date(t - dow * 86_400_000).toISOString().slice(0, 10);
}
/** Days added up per week, month or year, in order. Sums stay bigint. */
export function groupDays(days: readonly DayRow[], by: GroupBy): DayRow[] {
  const out = new Map<string, DayRow>();
  for (const d of days) {
    const k = bucketOf(d.day, by);
    const g = out.get(k) ?? { day: k, netMinor: 0n, deals: 0, volumeCentilots: 0n };
    g.netMinor += d.netMinor; g.deals += d.deals; g.volumeCentilots = (g.volumeCentilots ?? 0n) + (d.volumeCentilots ?? 0n);
    out.set(k, g);
  }
  return [...out.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/* ---------------- date range for order history ---------------- */
const DAY_MS = 86_400_000;
const EARLIEST = Date.UTC(2000, 0, 1);
/** A date range from the address bar: two YYYY-MM-DD days (UTC), start on or before end, both whole days, not before
 *  2000 and not after today. The end day counts in full: [start 00:00, end + 1 day 00:00). Anything else → null. */
export function parseRange(from: unknown, to: unknown, now: number): { from: Date; to: Date } | null {
  const day = (v: unknown): number | null => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const t = Date.parse(`${v}T00:00:00.000Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? t : null;
  };
  const a = day(from), b = day(to);
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  if (a === null || b === null || a > b || a < EARLIEST || b > today) return null;
  return { from: new Date(a), to: new Date(b + DAY_MS) };
}

/* ---------------- cursor for order history (keyset: closed_at, id) ---------------- */
export function encodeCursor(d: Pick<Deal, 'closedAt' | 'id'>): string {
  return Buffer.from(`${d.closedAt.toISOString()}|${d.id}`).toString('base64url');
}
export function decodeCursor(v: unknown): { closedAt: Date; id: string } | null {
  if (typeof v !== 'string' || v.length > 80 || !/^[A-Za-z0-9_-]+$/.test(v)) return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|(\d{1,18})$/.exec(Buffer.from(v, 'base64url').toString('utf8'));
  if (!m || Number.isNaN(Date.parse(m[1]!))) return null;
  return { closedAt: new Date(m[1]!), id: m[2]! };
}

/* ---------------- storage ---------------- */
const big = (v: unknown) => BigInt(String(v ?? '0'));
const bigOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : BigInt(String(v)));
const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

export class PerformanceRepo {
  constructor(private readonly q: Query) {}

  async accounts(userId: string): Promise<PerfAccount[]> {
    const rows = await this.q(`SELECT id, number, kind, type_id, currency, status, nickname FROM trading_accounts WHERE user_id = $1 ORDER BY created_at, id`, [userId]);
    return rows.map((r) => ({ id: String(r.id), number: String(r.number), kind: r.kind as 'real' | 'demo', typeId: String(r.type_id), currency: String(r.currency), status: String(r.status), nickname: String(r.nickname ?? '') }));
  }

  // Every query below repeats the owner check (a.user_id = $1) even though the account list was checked
  // before: if a caller ever passed someone else's account id, the database still returns nothing.
  private where = `a.user_id = $1 AND d.trading_account_id = ANY($2::uuid[]) AND d.currency = $3 AND d.closed_at >= $4 AND d.closed_at < $5 AND ($6::text IS NULL OR d.symbol = $6)`;
  private params(s: Scope) { return [s.userId, s.accountIds, s.currency, s.from.toISOString(), s.to.toISOString(), s.symbol]; }

  async summary(s: Scope): Promise<Summary> {
    const net = `(d.profit_minor + d.commission_minor + d.swap_minor)`;
    const r = (await this.q(`
      SELECT count(*)::text AS deals,
             count(*) FILTER (WHERE ${net} > 0)::text AS wins,
             count(*) FILTER (WHERE ${net} < 0)::text AS losses,
             coalesce(sum(${net}::numeric), 0)::text AS net,
             coalesce(sum(${net}::numeric) FILTER (WHERE ${net} > 0), 0)::text AS gp,
             coalesce(sum(${net}::numeric) FILTER (WHERE ${net} < 0), 0)::text AS gl,
             coalesce(sum(d.commission_minor::numeric), 0)::text AS comm,
             coalesce(sum(d.swap_minor::numeric), 0)::text AS swap,
             coalesce(sum(d.swap_saved_minor::numeric), 0)::text AS saved,
             coalesce(sum(d.volume_centilots::numeric), 0)::text AS vol,
             max(${net})::text AS best, min(${net})::text AS worst,
             count(*) FILTER (WHERE d.commission_minor = 0)::text AS nocomm
        FROM trade_deals d JOIN trading_accounts a ON a.id = d.trading_account_id
       WHERE ${this.where}`, this.params(s)))[0]!;
    return {
      deals: Number(r.deals), wins: Number(r.wins), losses: Number(r.losses), netMinor: big(r.net), grossProfitMinor: big(r.gp), grossLossMinor: big(r.gl),
      commissionMinor: big(r.comm), swapMinor: big(r.swap), swapSavedMinor: big(r.saved), volumeCentilots: big(r.vol),
      bestMinor: bigOrNull(r.best), worstMinor: bigOrNull(r.worst), noCommissionDeals: Number(r.nocomm),
    };
  }

  /** Net result per UTC day. */
  async daily(s: Scope): Promise<DayRow[]> {
    const rows = await this.q(`
      SELECT to_char((d.closed_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
             sum((d.profit_minor + d.commission_minor + d.swap_minor)::numeric)::text AS net, count(*)::text AS n,
             sum(d.volume_centilots::numeric)::text AS vol
        FROM trade_deals d JOIN trading_accounts a ON a.id = d.trading_account_id
       WHERE ${this.where}
       GROUP BY 1 ORDER BY 1`, this.params(s));
    return rows.map((r) => ({ day: String(r.day), netMinor: big(r.net), deals: Number(r.n), volumeCentilots: big(r.vol ?? 0) }));
  }

  async symbols(s: Omit<Scope, 'symbol'>): Promise<string[]> {
    const rows = await this.q(`SELECT DISTINCT d.symbol FROM trade_deals d JOIN trading_accounts a ON a.id = d.trading_account_id WHERE ${this.where} ORDER BY 1`, this.params({ ...s, symbol: null }));
    return rows.map((r) => String(r.symbol));
  }

  /** Newest first; `after` continues from the last row of the previous page. */
  async deals(s: Scope, limit: number, after: { closedAt: Date; id: string } | null): Promise<Deal[]> {
    const rows = await this.q(`
      SELECT d.id::text AS id, d.trading_account_id, d.ticket::text AS ticket, d.symbol, d.side, d.volume_centilots, d.digits,
             d.open_price_points::text AS op, d.close_price_points::text AS cp, d.opened_at, d.closed_at,
             d.profit_minor::text AS profit, d.commission_minor::text AS comm, d.swap_minor::text AS swap, d.swap_saved_minor::text AS saved, d.currency
        FROM trade_deals d JOIN trading_accounts a ON a.id = d.trading_account_id
       WHERE ${this.where} AND ($7::timestamptz IS NULL OR (d.closed_at, d.id) < ($7::timestamptz, $8::bigint))
       ORDER BY d.closed_at DESC, d.id DESC
       LIMIT $9`, [...this.params(s), after ? after.closedAt.toISOString() : null, after ? after.id : null, limit]);
    return rows.map((r) => ({
      id: String(r.id), accountId: String(r.trading_account_id), ticket: String(r.ticket), symbol: String(r.symbol), side: r.side as 'buy' | 'sell',
      volumeCentilots: Number(r.volume_centilots), digits: Number(r.digits), openPricePoints: big(r.op), closePricePoints: big(r.cp),
      openedAt: date(r.opened_at), closedAt: date(r.closed_at), profitMinor: big(r.profit), commissionMinor: big(r.comm), swapMinor: big(r.swap), swapSavedMinor: big(r.saved), currency: String(r.currency).trim(),
    }));
  }

  /** Saved daily equity of these accounts of this customer (summed per day), in [from, to); see migration 0057. */
  async equityDays(s: Omit<Scope, 'symbol'>): Promise<EquityDay[]> {
    const rows = await this.q(`
      SELECT to_char(e.day, 'YYYY-MM-DD') AS day, sum(e.equity_minor)::text AS eq, sum(e.balance_minor)::text AS bal
        FROM equity_snapshots e JOIN trading_accounts a ON a.id = e.trading_account_id
       WHERE a.user_id = $1 AND e.trading_account_id = ANY($2::uuid[]) AND e.currency = $3 AND e.day >= $4::date AND e.day < $5::date
       GROUP BY e.day ORDER BY e.day`, [s.userId, s.accountIds, s.currency, s.from.toISOString().slice(0, 10), s.to.toISOString().slice(0, 10)]);
    return rows.map((x) => ({ day: String(x.day), equityMinor: big(x.eq), balanceMinor: big(x.bal) }));
  }

  /** Open positions on the given accounts of this customer (user_id is checked in SQL too), opened in [from, to). */
  async openPositions(userId: string, accountIds: readonly string[], from: Date, to: Date, limit = OPEN_MAX): Promise<OpenPosition[]> {
    const rows = await this.q(`
      SELECT id::text AS id, trading_account_id, ticket::text AS ticket, symbol, side, volume_centilots, digits,
             open_price_points::text AS op, stop_loss_points::text AS sl, take_profit_points::text AS tp, opened_at, currency
        FROM positions
       WHERE user_id = $1 AND trading_account_id = ANY($2::uuid[]) AND status = 'open' AND opened_at >= $3 AND opened_at < $4
       ORDER BY opened_at DESC, id DESC
       LIMIT $5`, [userId, accountIds, from.toISOString(), to.toISOString(), Math.max(1, Math.min(limit, OPEN_MAX))]);
    return rows.map((r) => ({
      id: String(r.id), accountId: String(r.trading_account_id), ticket: String(r.ticket), symbol: String(r.symbol), side: r.side as 'buy' | 'sell',
      volumeCentilots: Number(r.volume_centilots), digits: Number(r.digits), openPricePoints: big(r.op),
      stopLossPoints: r.sl == null ? null : big(r.sl), takeProfitPoints: r.tp == null ? null : big(r.tp), openedAt: date(r.opened_at), currency: String(r.currency).trim(),
    }));
  }
}

export const OPEN_MAX = 500;
export interface EquityDay { day: string; equityMinor: bigint; balanceMinor: bigint }
/** One equity value per group (day, week, month or year): the last saved day in the group. */
export function groupEquity(days: readonly EquityDay[], by: GroupBy): EquityDay[] {
  const out = new Map<string, EquityDay>();
  for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) out.set(bucketOf(d.day, by), { ...d, day: bucketOf(d.day, by) });
  return [...out.values()];
}
export interface OpenPosition {
  id: string; accountId: string; ticket: string; symbol: string; side: 'buy' | 'sell'; volumeCentilots: number; digits: number;
  openPricePoints: bigint; stopLossPoints: bigint | null; takeProfitPoints: bigint | null; openedAt: Date; currency: string;
}

/* ---------------- service ---------------- */
/** `from`/`to`: a day range (see parseRange) that wins over `period`; `period: 'all'` means from the first trade on. */
export interface PerfQuery { account?: string; currency?: string; period?: string; symbol?: string; cursor?: string; by?: string; from?: string; to?: string }
export interface PerfFilter { account: string | null; currency: string; period: Period; symbol: string | null; by: GroupBy }

export type Overview =
  | { ok: false; reason: 'no_accounts' | 'not_found' }
  | { ok: true; filter: PerfFilter; accounts: PerfAccount[]; currencies: string[]; symbols: string[]; from: Date; to: Date; summary: Summary; days: DayRow[]; lifetimeVolumeCentilots: bigint; scopeIds: string[]; equity: EquityDay[] };

export class PerformanceService {
  /** `show` decides which of the customer's accounts count (e.g. real accounts only); the rest are left out everywhere. */
  constructor(private readonly repo: PerformanceRepo, private readonly now: () => number = Date.now, private readonly show: (a: PerfAccount) => boolean = () => true) {}

  /** Checks the filter against the customer's own accounts. Someone else's (or a made-up) account id → not_found. */
  private async scope(userId: string, q: PerfQuery): Promise<{ ok: false; reason: 'no_accounts' | 'not_found' } | { ok: true; filter: PerfFilter; scope: Omit<Scope, 'symbol'>; accounts: PerfAccount[]; currencies: string[] }> {
    const accounts = (await this.repo.accounts(userId)).filter((a) => this.show(a));
    if (!accounts.length) return { ok: false, reason: 'no_accounts' };
    const currencies = [...new Set(accounts.map((a) => a.currency))].sort();
    const period: Period = typeof q.period === 'string' && Object.hasOwn(PERIODS, q.period) ? (q.period as Period) : '30d';
    let account: PerfAccount | null = null;
    if (q.account) {
      account = isUuid(q.account) ? accounts.find((a) => a.id === q.account) ?? null : null;
      if (!account) return { ok: false, reason: 'not_found' };
    }
    const currency = account?.currency ?? (typeof q.currency === 'string' && currencies.includes(q.currency) ? q.currency : currencies.includes('USD') ? 'USD' : currencies[0]!);
    const range = parseRange(q.from, q.to, this.now());
    const to = range?.to ?? new Date(Math.floor(this.now() / 86_400_000) * 86_400_000 + 86_400_000); // end of today (UTC)
    const from = range?.from ?? (q.period === 'all' ? new Date(0) : new Date(to.getTime() - PERIODS[period] * 86_400_000));
    const ids = account ? [account.id] : accounts.filter((a) => a.currency === currency).map((a) => a.id);
    const by: GroupBy = typeof q.by === 'string' && (GROUP_BY as readonly string[]).includes(q.by) ? (q.by as GroupBy) : DEFAULT_BY[period];
    return { ok: true, filter: { account: account?.id ?? null, currency, period, symbol: null, by }, scope: { userId, accountIds: ids, currency, from, to }, accounts, currencies };
  }

  async overview(userId: string, q: PerfQuery): Promise<Overview> {
    const s = await this.scope(userId, q);
    if (!s.ok) return s;
    const symbols = await this.repo.symbols(s.scope);
    const symbol = typeof q.symbol === 'string' && symbols.includes(q.symbol) ? q.symbol : null;
    const scope = { ...s.scope, symbol };
    // Lifetime: the same accounts, currency and market, from the first trade on.
    const [summary, days, life, equity] = await Promise.all([this.repo.summary(scope), this.repo.daily(scope), this.repo.summary({ ...scope, from: new Date(0) }), this.repo.equityDays(s.scope)]);
    return { ok: true, filter: { ...s.filter, symbol }, accounts: s.accounts, currencies: s.currencies, symbols, from: scope.from, to: scope.to, summary, days: fillDays(days, scope.from, scope.to), lifetimeVolumeCentilots: life.volumeCentilots, scopeIds: [...scope.accountIds], equity };
  }

  async orders(userId: string, q: PerfQuery): Promise<{ ok: false; reason: 'no_accounts' | 'not_found' } | { ok: true; deals: Deal[]; next: string | null }> {
    const s = await this.scope(userId, q);
    if (!s.ok) return s;
    const symbol = typeof q.symbol === 'string' && /^[A-Z0-9.]{3,16}$/.test(q.symbol) ? q.symbol : null;
    const rows = await this.repo.deals({ ...s.scope, symbol }, ORDERS_PAGE + 1, decodeCursor(q.cursor));
    const deals = rows.slice(0, ORDERS_PAGE);
    return { ok: true, deals, next: rows.length > ORDERS_PAGE ? encodeCursor(deals[deals.length - 1]!) : null };
  }

  /** Open positions in the same scope (own accounts only; an unknown or foreign account id → not_found). */
  async open(userId: string, q: PerfQuery): Promise<{ ok: false; reason: 'no_accounts' | 'not_found' } | { ok: true; positions: OpenPosition[] }> {
    const s = await this.scope(userId, q);
    if (!s.ok) return s;
    return { ok: true, positions: await this.repo.openPositions(userId, s.scope.accountIds, s.scope.from, s.scope.to) };
  }

  /** CSV of closed trades. Numbers stay numbers; text cells a spreadsheet could run as a formula are neutralised. */
  async csv(userId: string, q: PerfQuery): Promise<{ ok: false; reason: 'no_accounts' | 'not_found' } | { ok: true; csv: string; rows: number }> {
    const s = await this.scope(userId, q);
    if (!s.ok) return s;
    const symbol = typeof q.symbol === 'string' && /^[A-Z0-9.]{3,16}$/.test(q.symbol) ? q.symbol : null;
    const deals = await this.repo.deals({ ...s.scope, symbol }, CSV_MAX_ROWS, null);
    const numbers = new Map(s.accounts.map((a) => [a.id, a.number]));
    const lines = [['Closed (UTC)', 'Opened (UTC)', 'Account', 'Ticket', 'Symbol', 'Side', 'Lots', 'Open price', 'Close price', 'Profit', 'Commission', 'Swap', 'Net', 'Currency'].join(',')];
    for (const d of deals) {
      lines.push([d.closedAt.toISOString(), d.openedAt.toISOString(), numbers.get(d.accountId) ?? '', d.ticket, d.symbol, d.side, lots(d.volumeCentilots),
        price(d.openPricePoints, d.digits), price(d.closePricePoints, d.digits), minor(d.profitMinor, d.currency), minor(d.commissionMinor, d.currency),
        minor(d.swapMinor, d.currency), minor(netOf(d), d.currency), d.currency].map(csvCell).join(','));
    }
    return { ok: true, csv: `${lines.join('\r\n')}\r\n`, rows: deals.length };
  }
}

/** A plain number stays as is (so spreadsheets can add it up); any other cell starting like a formula gets a leading '. */
export function csvCell(v: string): string {
  const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const digitsOf = (currency: string) => (currency === 'JPY' ? 0 : 2);
export function minor(v: bigint, currency: string): string {
  const dg = digitsOf(currency);
  const neg = v < 0n; const a = neg ? -v : v;
  const s = a.toString().padStart(dg + 1, '0');
  return `${neg ? '-' : ''}${dg ? `${s.slice(0, -dg)}.${s.slice(-dg)}` : s}`;
}
export function price(points: bigint, digits: number): string {
  const s = points.toString().padStart(digits + 1, '0');
  return digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
}

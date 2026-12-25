/**
 * Deposit and withdrawal report (Step 25): read only. Requests made in a UTC day range, filtered by kind, status,
 * currency and method; a summary per currency and status and per method; a list for the page (500 rows) and for the
 * downloads (10,000 rows, CSV and Excel). Customers appear by id only: no name, email, destination or reason text.
 */
import type { Query } from '@helogen/identity';
import { cleanRange, type DayRange } from './range.ts';
import { writeXlsx, type Cell } from './xlsx.ts';

export const MONEY_PAGE_ROWS = 500;
export const MONEY_EXPORT_ROWS = 10_000;
export const DEPOSIT_STATUSES = ['created', 'pending', 'confirmed', 'failed', 'cancelled'] as const;
export const WITHDRAWAL_STATUSES = ['requested', 'approved', 'sent', 'completed', 'rejected', 'cancelled'] as const;

export interface MoneyFilter extends DayRange { kind: 'deposits' | 'withdrawals'; status: string | null; currency: string | null; method: string | null }
export interface MoneyRow {
  id: string; userId: string; createdAt: Date; doneAt: Date | null; status: string; provider: string; method: string; route: string | null;
  providerRef: string | null; currency: string; amountMinor: bigint; feeMinor: bigint;
}
export interface MoneySummary { currency: string; status: string; count: number; amountMinor: bigint; feeMinor: bigint }
export interface MethodSummary { currency: string; method: string; count: number; amountMinor: bigint }
export interface DaySummary { day: string; currency: string; count: number; amountMinor: bigint }
export interface MoneyReport { filter: MoneyFilter; total: number; rows: MoneyRow[]; byStatus: MoneySummary[]; byMethod: MethodSummary[]; byDay: DaySummary[] }

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const big = (v: unknown) => BigInt(String(v ?? 0));

export function cleanMoneyFilter(i: Record<string, unknown>, now = new Date()): MoneyFilter {
  const kind = one(i.kind) === 'withdrawals' ? 'withdrawals' : 'deposits';
  const st = String(one(i.status) ?? '');
  const statuses: readonly string[] = kind === 'deposits' ? DEPOSIT_STATUSES : WITHDRAWAL_STATUSES;
  const cur = String(one(i.currency) ?? '').trim().toUpperCase();
  const m = String(one(i.method) ?? '').trim();
  return {
    ...cleanRange(i, now), kind,
    status: statuses.includes(st) ? st : null,
    currency: /^[A-Z]{3}$/.test(cur) ? cur : null,
    method: /^[a-z0-9_]{2,32}$/.test(m) ? m : null,
  };
}

/** Done = the deposit confirmed, or the withdrawal's last change once it reached an end state. */
function source(f: MoneyFilter): string {
  return f.kind === 'deposits'
    ? `SELECT id, user_id, created_at, confirmed_at AS done_at, status, provider, method, route, provider_ref, currency, amount_minor, 0::bigint AS fee_minor FROM deposits`
    : `SELECT id, user_id, created_at, CASE WHEN status IN ('completed', 'rejected', 'cancelled') THEN updated_at END AS done_at, status, provider, method, route, provider_ref, currency, amount_minor, fee_minor FROM withdrawals`;
}
const WHERE = `created_at >= $1::date AND created_at < $2::date + 1 AND ($3::text IS NULL OR status = $3) AND ($4::text IS NULL OR currency = $4) AND ($5::text IS NULL OR method = $5)`;
const params = (f: MoneyFilter) => [f.from, f.to, f.status, f.currency, f.method];
const row = (r: Record<string, unknown>): MoneyRow => ({
  id: String(r.id), userId: String(r.user_id), createdAt: new Date(String(r.created_at)), doneAt: r.done_at ? new Date(String(r.done_at)) : null,
  status: String(r.status), provider: String(r.provider), method: String(r.method), route: r.route === null || r.route === undefined ? null : String(r.route),
  providerRef: r.provider_ref === null || r.provider_ref === undefined ? null : String(r.provider_ref), currency: String(r.currency).trim(),
  amountMinor: big(r.amount_minor), feeMinor: big(r.fee_minor),
});

async function list(q: Query, f: MoneyFilter, limit: number): Promise<MoneyRow[]> {
  return (await q(`SELECT * FROM (${source(f)}) x WHERE ${WHERE} ORDER BY created_at DESC, id LIMIT ${Math.max(1, Math.min(limit, MONEY_EXPORT_ROWS))}`, params(f))).map(row);
}

export async function moneyReport(q: Query, f: MoneyFilter, limit = MONEY_PAGE_ROWS): Promise<MoneyReport> {
  const done = f.kind === 'deposits' ? `'confirmed'` : `'completed'`;
  const [rows, byStatus, byMethod, byDay] = await Promise.all([
    list(q, f, limit),
    q(`SELECT currency, status, count(*)::int AS n, sum(amount_minor)::text AS amt, sum(fee_minor)::text AS fee FROM (${source(f)}) x WHERE ${WHERE} GROUP BY currency, status ORDER BY currency, status`, params(f)),
    q(`SELECT currency, method, count(*)::int AS n, sum(amount_minor)::text AS amt FROM (${source(f)}) x WHERE ${WHERE} AND status = ${done} GROUP BY currency, method ORDER BY currency, sum(amount_minor) DESC`, params(f)),
    q(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, currency, count(*)::int AS n, sum(amount_minor)::text AS amt FROM (${source(f)}) x WHERE ${WHERE} AND status = ${done} GROUP BY 1, 2 ORDER BY 1, 2`, params(f)),
  ]);
  return {
    filter: f, rows, total: byStatus.reduce((s, r) => s + Number(r.n), 0),
    byStatus: byStatus.map((r) => ({ currency: String(r.currency).trim(), status: String(r.status), count: Number(r.n), amountMinor: big(r.amt), feeMinor: big(r.fee) })),
    byMethod: byMethod.map((r) => ({ currency: String(r.currency).trim(), method: String(r.method), count: Number(r.n), amountMinor: big(r.amt) })),
    byDay: byDay.map((r) => ({ day: String(r.day), currency: String(r.currency).trim(), count: Number(r.n), amountMinor: big(r.amt) })),
  };
}

export const amountText = (minor: bigint, currency: string) => {
  const d = currency === 'JPY' ? 0 : 2, neg = minor < 0n, s = (neg ? -minor : minor).toString().padStart(d + 1, '0');
  return `${neg ? '-' : ''}${d ? `${s.slice(0, -d)}.${s.slice(-d)}` : s}`;
};
const iso = (d: Date | null) => (d ? d.toISOString().replace('.000Z', 'Z') : '');

/** Header and rows for the downloads (amounts as decimal text in the currency's units). */
export async function moneyTable(q: Query, f: MoneyFilter): Promise<{ head: string[]; rows: string[][] }> {
  const head = ['id', 'customer_id', 'created_utc', 'done_utc', 'status', 'provider', 'method', 'route', 'provider_ref', 'currency', 'amount', ...(f.kind === 'withdrawals' ? ['fee'] : [])];
  const rows = (await list(q, f, MONEY_EXPORT_ROWS)).map((r) => [r.id, r.userId, iso(r.createdAt), iso(r.doneAt), r.status, r.provider, r.method, r.route ?? '', r.providerRef ?? '', r.currency,
    amountText(r.amountMinor, r.currency), ...(f.kind === 'withdrawals' ? [amountText(r.feeMinor, r.currency)] : [])]);
  return { head, rows };
}

const cell = (v: string) => {
  const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export async function moneyCsv(q: Query, f: MoneyFilter): Promise<{ body: string; rows: number }> {
  const t = await moneyTable(q, f);
  return { body: `﻿${[t.head, ...t.rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, rows: t.rows.length };
}
export async function moneyXlsx(q: Query, f: MoneyFilter): Promise<{ body: Buffer; rows: number }> {
  const t = await moneyTable(q, f);
  const r = await moneyReport(q, f, 1);
  const amount = (i: number) => (row: string[]): Cell[] => row.map((v, j) => (j === i || (f.kind === 'withdrawals' && j === i + 1) ? Number(v) : v));
  const summary: Cell[][] = [['currency', 'status', 'count', 'amount', 'fee'], ...r.byStatus.map((s) => [s.currency, s.status, s.count, Number(amountText(s.amountMinor, s.currency)), Number(amountText(s.feeMinor, s.currency))])];
  const methods: Cell[][] = [['currency', 'method', 'count', 'amount'], ...r.byMethod.map((m) => [m.currency, m.method, m.count, Number(amountText(m.amountMinor, m.currency))])];
  const about: Cell[][] = [['report', f.kind], ['from_utc', f.from], ['to_utc', f.to], ['status', f.status ?? 'all'], ['currency', f.currency ?? 'all'], ['method', f.method ?? 'all'], ['rows', t.rows.length], ['row_limit', MONEY_EXPORT_ROWS]];
  return { body: writeXlsx([{ name: f.kind === 'deposits' ? 'Deposits' : 'Withdrawals', rows: [t.head, ...t.rows.map(amount(10))] }, { name: 'By status', rows: summary }, { name: 'By method', rows: methods }, { name: 'About', rows: about }]), rows: t.rows.length };
}

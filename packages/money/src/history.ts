/**
 * Withdrawals history for staff (platform brief Step 16): search, filters, pages and CSV, read-only.
 *  - Every filter is checked here and passed as a query parameter; nothing from the browser reaches the SQL text.
 *  - Search finds a withdrawal id (or its first 8 characters), a customer id, a customer's exact email, or a provider or
 *    bank reference. Results never show the customer's destination, only its masked hint.
 *  - Pages go by time (newest first) with a cursor, so a page never repeats or skips rows while new ones arrive.
 *  - CSV cells can never run as formulas; at most CSV_MAX rows. The admin route checks permission and audits.
 */
import type { Query } from '@helogen/identity';

export const W_STATUSES = ['requested', 'approved', 'sent', 'completed', 'rejected', 'cancelled'] as const;
export type WStatus = (typeof W_STATUSES)[number];
export const W_STATUS_NAMES: Record<WStatus, string> = { requested: 'Waiting for approval', approved: 'Approved', sent: 'Sent', completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled' };
export const W_CHANNELS = ['bank', 'card', 'bkash', 'nagad', 'crypto', 'none'] as const;
export const PAGE_SIZE = 50;
export const CSV_MAX = 10_000;

export interface HistoryFilterInput { q?: unknown; status?: unknown; channel?: unknown; currency?: unknown; from?: unknown; to?: unknown; min?: unknown; max?: unknown; before?: unknown }
export interface CleanFilter { q: string | null; status: WStatus | null; channel: (typeof W_CHANNELS)[number] | null; currency: string | null; from: string | null; to: string | null; min: bigint | null; max: bigint | null; before: { at: string; id: string } | null }
export interface WithdrawalLine {
  id: string; userId: string; amountMinor: bigint; feeMinor: bigint; currency: string; status: WStatus; method: string; route: string; channel: string | null; hint: string | null;
  providerRef: string | null; payoutStatus: string | null; paidReference: string | null; rejectReason: string | null; approvals: number; needed: number; createdAt: Date; updatedAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const text = (v: unknown, max: number) => { const s = one(v); return typeof s === 'string' ? s.trim().slice(0, max) : ''; };
const amount = (v: unknown): bigint | null => {
  const s = text(v, 20);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return BigInt(w!) * 100n + BigInt(f.padEnd(2, '0'));
};
const validDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Keeps only valid filters (anything else is ignored, never an error). */
export function cleanFilter(i: HistoryFilterInput): CleanFilter {
  const q = text(i.q, 120);
  const status = W_STATUSES.find((s) => s === one(i.status)) ?? null;
  const channel = W_CHANNELS.find((c) => c === one(i.channel)) ?? null;
  const currency = text(i.currency, 3);
  const from = text(i.from, 10);
  const to = text(i.to, 10);
  const before = text(i.before, 80);
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z)_([0-9a-f-]{36})$/i.exec(before);
  return {
    q: q.length >= 3 && /^[\x20-\x7e]+$/.test(q) ? q : null, status, channel, currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
    from: validDay(from) ? from : null, to: validDay(to) ? to : null, min: amount(i.min), max: amount(i.max),
    before: m && UUID.test(m[2]!) && !Number.isNaN(Date.parse(m[1]!)) ? { at: m[1]!, id: m[2]! } : null,
  };
}

/** The filter as URL parameters (for the next page and the CSV link). */
export function filterParams(f: CleanFilter, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  const money = (v: bigint) => `${v / 100n}.${(v % 100n).toString().padStart(2, '0')}`;
  if (f.q) p.set('q', f.q);
  if (f.status) p.set('status', f.status);
  if (f.channel) p.set('channel', f.channel);
  if (f.currency) p.set('currency', f.currency);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.min !== null) p.set('min', money(f.min));
  if (f.max !== null) p.set('max', money(f.max));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

function where(f: CleanFilter): { sql: string; args: unknown[] } {
  const args: unknown[] = [];
  const parts: string[] = [];
  const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
  if (f.q) {
    const q = f.q;
    const ors: string[] = [];
    if (UUID.test(q)) { const a = arg(q.toLowerCase()); ors.push(`w.id = ${a}::uuid`, `w.user_id = ${a}::uuid`); }
    else if (/^[0-9a-f]{8}$/i.test(q)) ors.push(`w.id::text LIKE ${arg(`${q.toLowerCase()}%`)}`);
    if (/^[^\s@]+@[^\s@]+$/.test(q)) ors.push(`w.user_id IN (SELECT u.id FROM users u WHERE lower(u.email) = ${arg(q.toLowerCase())})`);
    const r = arg(q);
    ors.push(`w.provider_ref = ${r}`, `EXISTS (SELECT 1 FROM payouts px WHERE px.withdrawal_id = w.id AND (px.provider_ref = ${r} OR px.paid_reference = ${r}))`);
    parts.push(`(${ors.join(' OR ')})`);
  }
  if (f.status) parts.push(`w.status = ${arg(f.status)}`);
  if (f.channel) parts.push(f.channel === 'none' ? 'w.payout_channel IS NULL' : `w.payout_channel = ${arg(f.channel)}`);
  if (f.currency) parts.push(`w.currency = ${arg(f.currency)}`);
  if (f.from) parts.push(`w.created_at >= ${arg(f.from)}::date`);
  if (f.to) parts.push(`w.created_at < ${arg(f.to)}::date + 1`);
  if (f.min !== null) parts.push(`w.amount_minor >= ${arg(f.min.toString())}::bigint`);
  if (f.max !== null) parts.push(`w.amount_minor <= ${arg(f.max.toString())}::bigint`);
  if (f.before) parts.push(`(w.created_at, w.id) < (${arg(f.before.at)}::timestamptz, ${arg(f.before.id)}::uuid)`);
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', args };
}

const COLS = `w.id, w.user_id, w.amount_minor, w.fee_minor, w.currency, w.status, w.method, w.route, w.payout_channel, w.destination_hint, w.provider_ref, w.reject_reason,
  w.approvals_needed, w.created_at, w.updated_at, to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text,
  (SELECT count(*) FROM withdrawal_approvals a WHERE a.withdrawal_id = w.id)::int AS approvals, p.status AS payout_status, p.paid_reference`;

const toLine = (r: Record<string, unknown>): WithdrawalLine => ({
  id: String(r.id), userId: String(r.user_id), amountMinor: BigInt(String(r.amount_minor)), feeMinor: BigInt(String(r.fee_minor ?? 0)), currency: String(r.currency),
  status: r.status as WStatus, method: String(r.method), route: String(r.route), channel: r.payout_channel ? String(r.payout_channel) : null,
  hint: r.destination_hint ? String(r.destination_hint) : null, providerRef: r.provider_ref ? String(r.provider_ref) : null, payoutStatus: r.payout_status ? String(r.payout_status) : null,
  paidReference: r.paid_reference ? String(r.paid_reference) : null, rejectReason: r.reject_reason ? String(r.reject_reason) : null,
  approvals: Number(r.approvals), needed: Number(r.approvals_needed), createdAt: new Date(String(r.created_at)), updatedAt: new Date(String(r.updated_at)),
});

/** One page, newest first, plus the cursor of the next page (null on the last one) and totals for the whole filter. */
export async function withdrawalHistory(q: Query, f: CleanFilter, pageSize = PAGE_SIZE): Promise<{ rows: WithdrawalLine[]; next: string | null; totals: { currency: string; count: number; amountMinor: bigint; feeMinor: bigint }[] }> {
  const w = where(f);
  const size = Math.max(1, Math.min(200, pageSize));
  const rows = await q(`SELECT ${COLS} FROM withdrawals w LEFT JOIN payouts p ON p.withdrawal_id = w.id ${w.sql} ORDER BY w.created_at DESC, w.id DESC LIMIT ${size + 1}`, w.args);
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  const noCursor = where({ ...f, before: null });
  const totals = await q(`SELECT w.currency, count(*)::int AS n, sum(w.amount_minor)::text AS amt, sum(w.fee_minor)::text AS fee FROM withdrawals w ${noCursor.sql} GROUP BY w.currency ORDER BY w.currency`, noCursor.args);
  return {
    rows: page.map(toLine),
    next: rows.length > size && last ? `${String(last.at_text)}_${String(last.id)}` : null,
    totals: totals.map((t) => ({ currency: String(t.currency), count: Number(t.n), amountMinor: BigInt(String(t.amt)), feeMinor: BigInt(String(t.fee ?? 0)) })),
  };
}

const cell = (v: string) => {
  const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const amt = (v: bigint) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${((v < 0n ? -v : v) % 100n).toString().padStart(2, '0')}`;

/** The whole filter as CSV (newest first, at most CSV_MAX rows). `truncated` says when more rows matched. */
export async function withdrawalHistoryCsv(q: Query, f: CleanFilter): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const w = where({ ...f, before: null });
  const rows = await q(`SELECT ${COLS} FROM withdrawals w LEFT JOIN payouts p ON p.withdrawal_id = w.id ${w.sql} ORDER BY w.created_at DESC, w.id DESC LIMIT ${CSV_MAX + 1}`, w.args);
  const lines = [['withdrawal', 'customer', 'asked (UTC)', 'updated (UTC)', 'status', 'amount', 'fee', 'paid out', 'currency', 'method', 'route', 'payout method', 'to', 'payout', 'provider reference', 'bank reference', 'approvals', 'reject reason'].join(',')];
  for (const r of rows.slice(0, CSV_MAX).map(toLine)) {
    lines.push([r.id, r.userId, r.createdAt.toISOString(), r.updatedAt.toISOString(), r.status, amt(r.amountMinor), amt(r.feeMinor), amt(r.amountMinor - r.feeMinor), r.currency,
      r.method, r.route, r.channel ?? '', r.hint ?? '', r.payoutStatus ?? '', r.providerRef ?? '', r.paidReference ?? '', `${r.approvals}/${r.needed}`, r.rejectReason ?? ''].map((v) => cell(String(v))).join(','));
  }
  return { csv: `${lines.join('\r\n')}\r\n`, rows: Math.min(rows.length, CSV_MAX), truncated: rows.length > CSV_MAX };
}

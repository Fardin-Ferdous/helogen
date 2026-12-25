/**
 * Reconciliation and regulator reports (Step 27). Four kinds, each made from the database at the moment staff ask:
 *  - reconciliation: LedgerRepo.reconcile() (cached balances, balanced entries, currencies net to zero, no negative
 *    customer balance, deposits and holds match their entries, partner payments) plus the balance of every account kind.
 *  - client_funds: what customers held at the end of the last day of the period, per currency, from the postings.
 *  - large_transactions: confirmed deposits and paid withdrawals at or above a threshold, customers by id.
 *  - aml_summary: AML cases opened, closed and still open, by rule and severity; counts only.
 * Each file is stored in regulatory_reports with who and when; the database checks its SHA-256 and keeps it forever.
 */
import { createHash } from 'node:crypto';
import type { Query } from '@helogen/identity';
import { cleanRange, type DayRange } from './range.ts';
import { writeXlsx, XLSX_TYPE, type Cell } from './xlsx.ts';
import { amountText } from './money-report.ts';

export const REGULATORY_KINDS = ['reconciliation', 'client_funds', 'large_transactions', 'aml_summary'] as const;
export type RegulatoryKind = (typeof REGULATORY_KINDS)[number];
export const REGULATORY_NAMES: Record<RegulatoryKind, string> = {
  reconciliation: 'Ledger reconciliation', client_funds: 'Client funds', large_transactions: 'Large transactions', aml_summary: 'AML summary',
};
export const DEFAULT_LARGE_THRESHOLD = '10000';
const MAX_ROWS = 50_000;

export interface RegulatoryInput extends DayRange { kind: RegulatoryKind; format: 'csv' | 'xlsx'; threshold: string }
export interface Table { head: string[]; rows: Cell[][]; problems: number }
export type Reconcile = () => Promise<{ problems: string[]; totals: Record<string, string> }>;

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
/** Checked input; null when the kind or the threshold is not valid. */
export function cleanRegulatory(i: Record<string, unknown>, now = new Date()): RegulatoryInput | null {
  const kind = String(one(i.kind) ?? '');
  if (!(REGULATORY_KINDS as readonly string[]).includes(kind)) return null;
  const t = String(one(i.threshold) ?? '').trim().replace(/,/g, '') || DEFAULT_LARGE_THRESHOLD;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t) || Number(t) <= 0) return null;
  return { ...cleanRange(i, now), kind: kind as RegulatoryKind, format: one(i.format) === 'xlsx' ? 'xlsx' : 'csv', threshold: t };
}
/** "10000.5" → minor units for the currency. */
const toMinor = (t: string, currency: string) => {
  const [w, f = ''] = t.split('.');
  return currency === 'JPY' ? BigInt(w!) : BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2));
};
const big = (v: unknown) => BigInt(String(v ?? 0));

export async function buildTable(q: Query, f: RegulatoryInput, reconcile: Reconcile): Promise<Table> {
  const end = [f.to];
  if (f.kind === 'reconciliation') {
    const r = await reconcile();
    const kinds = await q(`SELECT a.kind, a.currency, count(*)::int AS n, coalesce(sum(b.balance), 0)::text AS bal FROM ledger_accounts a LEFT JOIN ledger_balances b ON b.account_id = a.id GROUP BY a.kind, a.currency ORDER BY a.currency, a.kind`, []);
    const rows: Cell[][] = [
      ['result', r.problems.length ? 'problems found' : 'all checks pass', String(r.problems.length), ''],
      ...r.problems.slice(0, 1000).map((p): Cell[] => ['problem', p, '', '']),
      ...Object.entries(r.totals).sort().map(([c, v]): Cell[] => ['customer_funds_now', c, '', amountText(BigInt(v), c)]),
      ...kinds.map((k): Cell[] => ['account_kind_balance', `${String(k.kind)} ${String(k.currency).trim()}`, Number(k.n), amountText(big(k.bal), String(k.currency).trim())]),
    ];
    return { head: ['section', 'item', 'count', 'amount'], rows, problems: r.problems.length };
  }
  if (f.kind === 'client_funds') {
    const rows = await q(
      `WITH bal AS (
         SELECT a.user_id, a.kind, a.currency, sum(p.amount) AS s FROM postings p JOIN journal_entries e ON e.id = p.entry_id JOIN ledger_accounts a ON a.id = p.account_id
         WHERE e.created_at < $1::date + 1 AND a.kind IN ('wallet', 'trading', 'withdrawal_hold') GROUP BY a.user_id, a.kind, a.currency)
       SELECT currency,
         coalesce(sum(s) FILTER (WHERE kind = 'wallet'), 0)::text AS wallets,
         coalesce(sum(s) FILTER (WHERE kind = 'trading'), 0)::text AS trading,
         coalesce(sum(s) FILTER (WHERE kind = 'withdrawal_hold'), 0)::text AS held,
         count(DISTINCT user_id) FILTER (WHERE kind IN ('wallet', 'trading') AND s > 0)::int AS customers
       FROM bal GROUP BY currency ORDER BY currency`, end);
    return {
      head: ['as_at_end_of_utc_day', 'currency', 'customers_with_funds', 'wallets', 'trading_accounts', 'customer_total', 'held_for_withdrawals', 'owed_to_customers'],
      rows: rows.map((r): Cell[] => {
        const c = String(r.currency).trim(), w = big(r.wallets), t = big(r.trading), h = big(r.held);
        return [f.to, c, Number(r.customers), amountText(w, c), amountText(t, c), amountText(w + t, c), amountText(h, c), amountText(w + t + h, c)];
      }),
      problems: 0,
    };
  }
  if (f.kind === 'large_transactions') {
    const rows = await q(
      `SELECT * FROM (
         SELECT 'deposit' AS kind, d.id, d.user_id, d.confirmed_at AS at, d.method, d.currency, d.amount_minor FROM deposits d
           WHERE d.status = 'confirmed' AND d.confirmed_at >= $1::date AND d.confirmed_at < $2::date + 1
         UNION ALL
         SELECT 'withdrawal', w.id, w.user_id, w.updated_at, w.method, w.currency, w.amount_minor FROM withdrawals w
           WHERE w.status = 'completed' AND w.updated_at >= $1::date AND w.updated_at < $2::date + 1) x
       WHERE amount_minor >= CASE WHEN currency = 'JPY' THEN $3::numeric ELSE $3::numeric * 100 END
       ORDER BY at, id LIMIT ${MAX_ROWS}`, [f.from, f.to, f.threshold]);
    return {
      head: ['kind', 'id', 'customer_id', 'done_utc', 'method', 'currency', 'amount', 'threshold'],
      rows: rows.map((r): Cell[] => {
        const c = String(r.currency).trim();
        return [String(r.kind), String(r.id), String(r.user_id), new Date(String(r.at)).toISOString().replace('.000Z', 'Z'), String(r.method), c, amountText(big(r.amount_minor), c), amountText(toMinor(f.threshold, c), c)];
      }),
      problems: 0,
    };
  }
  const rows = await q(
    `SELECT rule, severity,
       count(*) FILTER (WHERE opened_at >= $1::date AND opened_at < $2::date + 1)::int AS opened,
       count(*) FILTER (WHERE closed_at >= $1::date AND closed_at < $2::date + 1)::int AS closed,
       count(*) FILTER (WHERE opened_at < $2::date + 1 AND (closed_at IS NULL OR closed_at >= $2::date + 1))::int AS open_at_end
     FROM aml_cases GROUP BY rule, severity ORDER BY rule, severity`, [f.from, f.to]);
  return { head: ['rule', 'severity', 'opened_in_period', 'closed_in_period', 'open_at_end'], rows: rows.map((r): Cell[] => [String(r.rule), String(r.severity), Number(r.opened), Number(r.closed), Number(r.open_at_end)]), problems: 0 };
}

const cell = (v: Cell) => {
  const s = v === null ? '' : String(v);
  const safe = /^-?\d+(\.\d+)?$/.test(s) ? s : /^[=+\-@\t\r|%]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function renderTable(t: Table, f: RegulatoryInput): { body: Buffer; type: string; name: string } {
  const name = `${f.kind.replace(/_/g, '-')}-${f.from}-to-${f.to}.${f.format}`;
  if (f.format === 'xlsx') {
    const about: Cell[][] = [['report', REGULATORY_NAMES[f.kind]], ['from_utc', f.from], ['to_utc', f.to], ['rows', t.rows.length], ...(f.kind === 'large_transactions' ? [['threshold', f.threshold] as Cell[]] : [])];
    return { body: writeXlsx([{ name: REGULATORY_NAMES[f.kind], rows: [t.head, ...t.rows] }, { name: 'About', rows: about }]), type: XLSX_TYPE, name };
  }
  return { body: Buffer.from(`﻿${[t.head, ...t.rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, 'utf8'), type: 'text/csv', name };
}

export interface RegulatoryListItem { id: string; kind: RegulatoryKind; from: string; to: string; fileName: string; rows: number; problems: number; sha256: string; createdBy: string; createdByName: string | null; createdAt: Date; bytes: number }

/** Make the report, store it and return its id. */
export async function generateRegulatory(q: Query, f: RegulatoryInput, staffId: string, reconcile: Reconcile): Promise<{ id: string; rows: number; problems: number; sha256: string }> {
  const t = await buildTable(q, f, reconcile);
  const file = renderTable(t, f);
  const sha256 = createHash('sha256').update(file.body).digest('hex');
  const r = (await q(
    `INSERT INTO regulatory_reports (kind, period_from, period_to, params, file_name, content_type, body, sha256, row_count, problems, created_by)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [f.kind, f.from, f.to, JSON.stringify(f.kind === 'large_transactions' ? { threshold: f.threshold, format: f.format } : { format: f.format }), file.name, file.type, file.body, sha256, t.rows.length, t.problems, staffId]))[0]!;
  return { id: String(r.id), rows: t.rows.length, problems: t.problems, sha256 };
}

export async function listRegulatory(q: Query, limit = 100): Promise<RegulatoryListItem[]> {
  return (await q(
    `SELECT r.id, r.kind, r.period_from::text AS f, r.period_to::text AS t, r.file_name, r.row_count, r.problems, r.sha256, r.created_by, s.name, r.created_at, octet_length(r.body) AS bytes
     FROM regulatory_reports r LEFT JOIN staff_users s ON s.id = r.created_by ORDER BY r.created_at DESC LIMIT ${Math.max(1, Math.min(limit, 500))}`, []))
    .map((r) => ({ id: String(r.id), kind: String(r.kind) as RegulatoryKind, from: String(r.f), to: String(r.t), fileName: String(r.file_name), rows: Number(r.row_count), problems: Number(r.problems),
      sha256: String(r.sha256), createdBy: String(r.created_by), createdByName: r.name === null || r.name === undefined ? null : String(r.name), createdAt: new Date(String(r.created_at)), bytes: Number(r.bytes) }));
}

/** The stored file, exactly as made. */
export async function regulatoryFile(q: Query, id: unknown): Promise<{ body: Buffer; type: string; name: string; sha256: string } | null> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = (await q(`SELECT body, content_type, file_name, sha256 FROM regulatory_reports WHERE id = $1`, [id]))[0];
  return r ? { body: Buffer.from(r.body as Uint8Array), type: String(r.content_type), name: String(r.file_name), sha256: String(r.sha256) } : null;
}

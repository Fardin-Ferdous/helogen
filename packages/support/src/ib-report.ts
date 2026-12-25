/**
 * IB report (Step 22): for each partner, over a date range (UTC days, both ends included):
 *  - clients (all active partner clients), new clients (joined in the range), traders (clients with closed real-account
 *    deals in the range) and lots traded;
 *  - broker income from those deals (USD: booked income for Helogen deals, the commission paid for trading-server
 *    deals; the same figure the revenue-share plans use);
 *  - what the partner earned in the range (own commission, upline share, CPA), what is held now and what was paid in
 *    the range, and the cost of the partner's clients (every commission level and CPA written for them in the range).
 * Read only. Partners appear by id and invite code; no client is named. The CSV is formula-safe.
 */
import type { Query } from '@helogen/identity';

export const IB_REPORT_MAX_DAYS = 366;
export const IB_CSV_MAX = 10_000;
export type IbStatusFilter = 'active' | 'suspended' | 'all';

export interface IbFilter { from: string; to: string; status: IbStatusFilter }
export interface IbLine {
  partnerId: string; code: string | null; status: string; plan: string | null; uplineId: string | null;
  clients: number; newClients: number; traders: number; centilots: number;
  incomeMinor: bigint; ownMinor: bigint; uplineMinor: bigint; cpaMinor: bigint; heldMinor: bigint; paidMinor: bigint; costMinor: bigint;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Default: the last 30 days. A bad or too-long range falls back to the default; from after to is swapped. */
export function cleanIbFilter(i: { from?: unknown; to?: unknown; status?: unknown }, now = new Date()): IbFilter {
  const today = now.toISOString().slice(0, 10);
  const monthAgo = new Date(now.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  let from = String(one(i.from) ?? '').slice(0, 10), to = String(one(i.to) ?? '').slice(0, 10);
  if (!validDay(from)) from = monthAgo;
  if (!validDay(to)) to = today;
  if (from > to) [from, to] = [to, from];
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= IB_REPORT_MAX_DAYS) { from = monthAgo; to = today; }
  const st = String(one(i.status) ?? '');
  return { from, to, status: st === 'suspended' || st === 'all' ? st : 'active' };
}

export async function ibReport(q: Query, f: IbFilter, limit = 500): Promise<{ rows: IbLine[]; totals: Omit<IbLine, 'partnerId' | 'code' | 'status' | 'plan' | 'uplineId'> & { partners: number } }> {
  const rows = await q(
    `WITH p AS (
       SELECT pa.user_id, pa.status, pa.plan_code, pa.parent_id, rc.code FROM partners pa LEFT JOIN referral_codes rc ON rc.user_id = pa.user_id
       WHERE pa.status IN ('active', 'suspended') AND ($3 = 'all' OR pa.status = $3)),
     cl AS (SELECT rf.referrer_id AS pid, rf.referred_id AS cid, rf.status, rf.created_at FROM referrals rf JOIN p ON p.user_id = rf.referrer_id WHERE rf.kind = 'partner'),
     d AS (
       SELECT cl.pid, cl.cid, td.id, td.volume_centilots FROM cl
       JOIN trading_accounts ta ON ta.user_id = cl.cid AND ta.kind = 'real'
       JOIN trade_deals td ON td.trading_account_id = ta.id
       WHERE cl.status = 'active' AND td.closed_at >= $1::date AND td.closed_at < $2::date + 1)
     SELECT p.user_id, p.code, p.status, p.plan_code, p.parent_id,
       (SELECT count(*) FROM cl WHERE cl.pid = p.user_id AND cl.status = 'active') AS clients,
       (SELECT count(*) FROM cl WHERE cl.pid = p.user_id AND cl.status <> 'blocked' AND cl.created_at >= $1::date AND cl.created_at < $2::date + 1) AS new_clients,
       (SELECT count(DISTINCT d.cid) FROM d WHERE d.pid = p.user_id) AS traders,
       (SELECT coalesce(sum(d.volume_centilots), 0) FROM d WHERE d.pid = p.user_id) AS centilots,
       (SELECT coalesce(sum(partner_deal_income(d.id, false)), 0) FROM d WHERE d.pid = p.user_id) AS income,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.partner_id = p.user_id AND c.level = 0 AND c.status <> 'blocked' AND c.created_at >= $1::date AND c.created_at < $2::date + 1) AS own,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.partner_id = p.user_id AND c.level > 0 AND c.status <> 'blocked' AND c.created_at >= $1::date AND c.created_at < $2::date + 1) AS upline,
       (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x WHERE x.partner_id = p.user_id AND x.status <> 'blocked' AND x.created_at >= $1::date AND x.created_at < $2::date + 1) AS cpa,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.partner_id = p.user_id AND c.status = 'held')
         + (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x WHERE x.partner_id = p.user_id AND x.status = 'held') AS held,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c WHERE c.partner_id = p.user_id AND c.status = 'paid' AND c.paid_at >= $1::date AND c.paid_at < $2::date + 1)
         + (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x WHERE x.partner_id = p.user_id AND x.status = 'paid' AND x.paid_at >= $1::date AND x.paid_at < $2::date + 1) AS paid,
       (SELECT coalesce(sum(c.amount_minor), 0) FROM partner_commissions c JOIN cl ON cl.cid = c.client_id AND cl.pid = p.user_id
          WHERE c.status <> 'blocked' AND c.created_at >= $1::date AND c.created_at < $2::date + 1)
         + (SELECT coalesce(sum(x.amount_minor), 0) FROM partner_cpa x WHERE x.partner_id = p.user_id AND x.status <> 'blocked' AND x.created_at >= $1::date AND x.created_at < $2::date + 1) AS cost
     FROM p ORDER BY income DESC, centilots DESC, p.user_id LIMIT $4`,
    [f.from, f.to, f.status, Math.max(1, Math.min(limit, IB_CSV_MAX))]);
  const big = (v: unknown) => BigInt(String(v ?? 0));
  const out: IbLine[] = rows.map((r) => ({
    partnerId: String(r.user_id), code: (r.code as string) ?? null, status: String(r.status), plan: (r.plan_code as string) ?? null, uplineId: (r.parent_id as string) ?? null,
    clients: Number(r.clients), newClients: Number(r.new_clients), traders: Number(r.traders), centilots: Number(r.centilots),
    incomeMinor: big(r.income), ownMinor: big(r.own), uplineMinor: big(r.upline), cpaMinor: big(r.cpa), heldMinor: big(r.held), paidMinor: big(r.paid), costMinor: big(r.cost),
  }));
  const totals = out.reduce((t, r) => ({
    partners: t.partners + 1, clients: t.clients + r.clients, newClients: t.newClients + r.newClients, traders: t.traders + r.traders, centilots: t.centilots + r.centilots,
    incomeMinor: t.incomeMinor + r.incomeMinor, ownMinor: t.ownMinor + r.ownMinor, uplineMinor: t.uplineMinor + r.uplineMinor, cpaMinor: t.cpaMinor + r.cpaMinor,
    heldMinor: t.heldMinor + r.heldMinor, paidMinor: t.paidMinor + r.paidMinor, costMinor: t.costMinor + r.costMinor,
  }), { partners: 0, clients: 0, newClients: 0, traders: 0, centilots: 0, incomeMinor: 0n, ownMinor: 0n, uplineMinor: 0n, cpaMinor: 0n, heldMinor: 0n, paidMinor: 0n, costMinor: 0n });
  return { rows: out, totals };
}

const cell = (v: string) => {
  const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const usd = (v: bigint) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${((v < 0n ? -v : v) % 100n).toString().padStart(2, '0')}`;
export const lotsText = (centilots: number) => `${Math.floor(centilots / 100)}.${String(centilots % 100).padStart(2, '0')}`;

export async function ibReportCsv(q: Query, f: IbFilter): Promise<{ csv: string; rows: number }> {
  const { rows } = await ibReport(q, f, IB_CSV_MAX);
  const head = ['partner_id', 'invite_code', 'status', 'plan', 'upline_id', 'clients', 'new_clients', 'traders', 'lots', 'broker_income_usd', 'own_commission_usd',
    'upline_share_usd', 'cpa_usd', 'held_now_usd', 'paid_usd', 'client_cost_usd', 'net_usd', 'from', 'to'];
  const lines = rows.map((r) => [r.partnerId, r.code ?? '', r.status, r.plan ?? '', r.uplineId ?? '', String(r.clients), String(r.newClients), String(r.traders), lotsText(r.centilots),
    usd(r.incomeMinor), usd(r.ownMinor), usd(r.uplineMinor), usd(r.cpaMinor), usd(r.heldMinor), usd(r.paidMinor), usd(r.costMinor), usd(r.incomeMinor - r.costMinor), f.from, f.to].map(cell).join(','));
  return { csv: `﻿${[head.join(','), ...lines].join('\r\n')}\r\n`, rows: rows.length };
}

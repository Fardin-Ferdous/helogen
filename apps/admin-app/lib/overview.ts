// The staff Overview (owner, 2026-12-15: "control the whole trader side from the staff panel"). Read only.
// What waits for this person, today's money, trading now, new customers and system health. Every block is shown
// only to the roles whose pages it links to (each of those pages checks again on the server). Numbers come from
// one counting query per block; nothing here calls an outside service, so the page stays fast.
import 'server-only';
import { cache } from 'react';
import { can, maskEmail, SWITCH_KEYS, type Staff } from '@helogen/staff';
import { services, type Services } from './services';
import { SWITCH_LABEL } from './queries';
import { visibleQueues, todoOf, overviewBlocks, type QueueCounts, type WorkQueue } from './overview-rules';

export type { WorkQueue } from './overview-rules';

const n = (v: unknown) => Number(v ?? 0) || 0;

/** Every queue's size in one statement (once per request, shared by the frame's bell and the Overview). */
const queueCounts = cache(async (staffId: string): Promise<QueueCounts> => {
  const s = (await services())!;
  const r = (await s.query(
    `SELECT
       (SELECT count(*) FROM approval_requests WHERE status = 'pending' AND expires_at > now()) AS approvals,
       (SELECT count(*) FROM approval_requests WHERE status = 'pending' AND expires_at > now() AND requested_by = $1::uuid) AS mine,
       (SELECT count(*) FROM withdrawals WHERE status = 'requested') AS withdrawals,
       (SELECT count(*) FROM manual_payments m JOIN deposits d ON d.id = m.deposit_id WHERE m.status = 'submitted' AND d.status = 'pending') AS deposits,
       (SELECT count(*) FROM kyc_submissions WHERE vendor = 'manual' AND status = 'pending') AS nid,
       (SELECT count(*) FROM tickets WHERE status = 'waiting_support') AS tickets,
       (SELECT count(*) FROM aml_cases WHERE status = 'open') AS aml,
       (SELECT count(*) FROM aml_cases WHERE status = 'open' AND severity = 'block') AS aml_block,
       (SELECT count(*) FROM referrals WHERE status = 'review') AS referrals,
       (SELECT count(*) FROM partners WHERE status = 'applied') AS partners`, [staffId]))[0] ?? {};
  return {
    approvals: n(r.approvals), mine: n(r.mine), withdrawals: n(r.withdrawals), deposits: n(r.deposits), nid: n(r.nid),
    tickets: n(r.tickets), aml: n(r.aml), amlBlock: n(r.aml_block), referrals: n(r.referrals), partners: n(r.partners),
  };
});

/** The queues this person works (filtered by role and permission), with their sizes. */
export async function workQueues(staff: Staff): Promise<{ queues: WorkQueue[]; mine: number }> {
  return visibleQueues(staff, await queueCounts(staff.id));
}

/** The number on the bell: everything waiting in this person's own work queues. */
export async function todoCount(staff: Staff): Promise<number> {
  return todoOf((await workQueues(staff)).queues);
}

export interface Sum { currency: string; count: number; minor: bigint }
const sums = (rows: Record<string, unknown>[]): Sum[] => rows.map((r) => ({ currency: String(r.currency), count: n(r.count), minor: BigInt(String(r.minor ?? 0)) }));

/** Money that moved today (UTC): confirmed deposits in, completed withdrawals out, and new requests. */
async function moneyToday(s: Services) {
  const [dep, wd, asks] = await Promise.all([
    s.query(`SELECT currency, count(*) AS count, coalesce(sum(amount_minor), 0) AS minor FROM deposits
             WHERE status = 'confirmed' AND confirmed_at >= date_trunc('day', now(), 'UTC') GROUP BY currency ORDER BY currency`, []),
    s.query(`SELECT currency, count(*) AS count, coalesce(sum(amount_minor), 0) AS minor FROM withdrawals
             WHERE status = 'completed' AND updated_at >= date_trunc('day', now(), 'UTC') GROUP BY currency ORDER BY currency`, []),
    s.query(`SELECT (SELECT count(*) FROM deposits WHERE created_at >= date_trunc('day', now(), 'UTC')) AS deposits,
                    (SELECT count(*) FROM withdrawals WHERE created_at >= date_trunc('day', now(), 'UTC')) AS withdrawals`, []),
  ]);
  return { in: sums(dep), out: sums(wd), depositRequests: n(asks[0]?.deposits), withdrawalRequests: n(asks[0]?.withdrawals) };
}

/** Trading right now, from the book itself (no live prices needed). */
async function tradingNow(s: Services) {
  const r = (await s.query(
    `SELECT (SELECT count(*) FROM positions WHERE status = 'open') AS open,
            (SELECT count(DISTINCT trading_account_id) FROM positions WHERE status = 'open') AS accounts,
            (SELECT coalesce(sum(volume_centilots), 0) FROM positions WHERE status = 'open') AS lots,
            (SELECT count(*) FROM positions WHERE status = 'open' AND side = 'buy') AS buys,
            (SELECT count(*) FROM positions WHERE status = 'closed' AND closed_at >= date_trunc('day', now(), 'UTC')) AS closed_today`, []))[0] ?? {};
  return { open: n(r.open), accounts: n(r.accounts), lots: n(r.lots) / 100, buys: n(r.buys), closedToday: n(r.closed_today) };
}

/** Whether customers can trade right now (the Markets page's pause, with its reason). */
async function market(s: Services) {
  const r = (await s.query(`SELECT trading_paused, pause_reason FROM market_settings WHERE id`, []))[0];
  // No settings row: trading is refused everywhere (the market config treats it as paused), so say so.
  if (!r) return { paused: true, reason: 'Market settings are missing.' };
  const paused = r.trading_paused === true || r.trading_paused === 't';
  return { paused, reason: paused && r.pause_reason != null ? String(r.pause_reason) : null };
}

/** Sign-ups: totals and the newest few (email masked unless this person may see personal data). */
async function newCustomers(s: Services, staff: Staff) {
  const [t, rows] = await Promise.all([
    s.query(`SELECT count(*) AS total, count(*) FILTER (WHERE created_at >= date_trunc('day', now(), 'UTC')) AS today,
                    count(*) FILTER (WHERE created_at >= now() - interval '7 days') AS week FROM users`, []),
    s.query(`SELECT id, email, country, status, created_at FROM users ORDER BY created_at DESC LIMIT 6`, []),
  ]);
  const full = can(staff, 'customers.personal');
  return {
    total: n(t[0]?.total), today: n(t[0]?.today), week: n(t[0]?.week),
    newest: rows.map((r) => ({ id: String(r.id), label: full ? String(r.email) : maskEmail(String(r.email)), country: String(r.country), status: String(r.status), createdAt: new Date(String(r.created_at)) })),
  };
}

/** Everything on the Overview for this person. Blocks they may not open come back as null. */
export async function overview(staff: Staff) {
  const s = (await services())!;
  const may = overviewBlocks(staff);
  const [work, money, trading, customers, switches, audit, markets] = await Promise.all([
    workQueues(staff),
    may.money ? moneyToday(s) : null,
    may.trading ? tradingNow(s) : null,
    may.customers ? newCustomers(s, staff) : null,
    s.staff.switches(),
    may.audit ? s.staff.verifyAudit() : null,
    market(s),
  ]);
  const engaged = switches.filter((x) => x.engaged && SWITCH_KEYS.includes(x.key as (typeof SWITCH_KEYS)[number]))
    .map((x) => ({ key: x.key, label: SWITCH_LABEL[x.key] ?? x.key, until: x.until }));
  return { ...work, money, trading, customers, switches: engaged, audit, market: markets, switchesLink: may.switches };
}

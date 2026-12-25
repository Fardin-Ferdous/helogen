// Read-only views for the back office. Personal data is masked unless the viewer may see it.
import { maskEmail, maskName, maskPhone, can, type Staff } from '@helogen/staff';
import { minorDigits } from '@helogen/money';
import type { Services } from './services';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface CustomerRow { id: string; email: string; country: string; status: string; createdAt: string }

/** Find customers by exact email, customer id or trading-account number (no partial matching: no browsing the list). */
export async function findCustomers(s: Services, staff: Staff, raw: string): Promise<CustomerRow[]> {
  const q = raw.trim().toLowerCase().slice(0, 254);
  if (!q) return [];
  const rows = UUID.test(q)
    ? await s.query(`SELECT id, email, country, status, created_at FROM users WHERE id = $1`, [q])
    : /^\d{8}$/.test(q)
      ? await s.query(`SELECT u.id, u.email, u.country, u.status, u.created_at FROM users u JOIN trading_accounts t ON t.user_id = u.id WHERE t.number = $1`, [q])
      : await s.query(`SELECT id, email, country, status, created_at FROM users WHERE email = $1`, [q]);
  const full = can(staff, 'customers.personal');
  return rows.map((r) => ({ id: String(r.id), email: full ? String(r.email) : maskEmail(String(r.email)), country: String(r.country), status: String(r.status), createdAt: new Date(String(r.created_at)).toISOString().slice(0, 10) }));
}

export const CUSTOMER_PAGE = 25;
const STATUSES = ['active', 'locked', 'closed'] as const;

/** Admins only (customers.browse): the newest customers a page at a time, optionally one status (for example every
 *  locked customer). Other roles keep the exact search above. The page records every view. */
export async function newestCustomers(s: Services, staff: Staff, raw: { page?: unknown; status?: unknown }) {
  if (!can(staff, 'customers.browse')) return null;
  const page = Math.min(Math.max(1, Math.floor(Number(raw.page) || 1)), 400);
  const status = (STATUSES as readonly string[]).includes(String(raw.status)) ? String(raw.status) : 'all';
  const rows = await s.query(`SELECT id, email, country, status, created_at FROM users WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
    [status === 'all' ? null : status, CUSTOMER_PAGE + 1, (page - 1) * CUSTOMER_PAGE]);
  const full = can(staff, 'customers.personal');
  const list: CustomerRow[] = rows.slice(0, CUSTOMER_PAGE).map((r) => ({ id: String(r.id), email: full ? String(r.email) : maskEmail(String(r.email)), country: String(r.country), status: String(r.status), createdAt: new Date(String(r.created_at)).toISOString().slice(0, 10) }));
  return { rows: list, page, more: rows.length > CUSTOMER_PAGE, status };
}

export async function customerDetail(s: Services, staff: Staff, id: string) {
  if (!UUID.test(id)) return null;
  const u = (await s.query(`SELECT id, email, country, status, created_at, email_verified_at FROM users WHERE id = $1`, [id]))[0];
  if (!u) return null;
  const full = can(staff, 'customers.personal');
  const [kycStatus, profile, phone, accounts, history, cases, submissions, docs] = await Promise.all([
    s.kyc.status(id),
    full ? s.kyc.profile(id) : Promise.resolve(null),
    s.kyc.phoneOnFile(id),
    s.query(`SELECT a.id, a.kind, a.currency, b.balance, t.number FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id
             LEFT JOIN trading_accounts t ON t.id = a.trading_account_id WHERE a.user_id = $1 ORDER BY a.kind DESC, a.created_at`, [id]),
    s.ledger.history(id, { limit: 50 }),
    s.kyc.openCases(id),
    full ? s.kyc.submissions(id) : Promise.resolve([]),
    full ? s.kyc.documents(id) : Promise.resolve([]),
  ]);
  const name = profile ? `${profile.firstName} ${profile.lastName}` : null;
  return {
    id, country: String(u.country), status: String(u.status), createdAt: new Date(String(u.created_at)).toISOString().slice(0, 10),
    email: full ? String(u.email) : maskEmail(String(u.email)),
    phone: phone ? (full ? phone : maskPhone(phone)) : null,
    name: name ? (full ? name : maskName(name)) : null,
    profile: full ? profile : null,
    kyc: kycStatus,
    accounts: accounts.map((a) => ({ id: String(a.id), kind: String(a.kind), currency: String(a.currency), balanceMinor: BigInt(String(a.balance)), number: a.number ? String(a.number) : null })),
    history, cases, submissions, docs, full,
  };
}

/** Withdrawals waiting for staff, oldest first. */
export async function pendingWithdrawals(s: Services) {
  return (await s.query(
    `SELECT w.id, w.user_id, w.amount_minor, w.currency, w.route, w.destination_hint, w.fee_minor, w.approvals_needed, w.created_at,
            coalesce((SELECT array_agg(a.approver_id::text) FROM withdrawal_approvals a WHERE a.withdrawal_id = w.id), '{}') AS approvers
     FROM withdrawals w WHERE w.status = 'requested' ORDER BY w.created_at LIMIT 200`, []))
    .map((r) => ({ id: String(r.id), userId: String(r.user_id), amountMinor: BigInt(String(r.amount_minor)), currency: String(r.currency), route: String(r.route), hint: r.destination_hint ? String(r.destination_hint) : null, feeMinor: BigInt(String(r.fee_minor ?? 0)),
      needed: Number(r.approvals_needed), approvers: (Array.isArray(r.approvers) ? r.approvers : String(r.approvers).replace(/[{}]/g, '').split(',').filter(Boolean)).map(String), createdAt: new Date(String(r.created_at)) }));
}

export async function staffNames(s: Services): Promise<Map<string, string>> {
  return new Map((await s.staff.repo.list()).map((x) => [x.id, x.name]));
}

/** Integer minor units as text, with the currency's own decimals (JPY has none) and thousands commas. */
export function money(minor: bigint, currency: string) {
  const code = currency.trim();
  const d = minorDigits(code); const unit = 10n ** BigInt(d);
  const neg = minor < 0n; const v = neg ? -minor : minor;
  const whole = (v / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '−' : ''}${whole}${d ? `.${(v % unit).toString().padStart(d, '0')}` : ''} ${code}`;
}

/** Plain names for the emergency switches (shown on the switches and approvals pages). */
export const SWITCH_LABEL: Record<string, string> = { pause_withdrawals: 'Pause all withdrawals', pause_deposits: 'Pause all deposits', pause_transfers: 'Pause transfers', read_only_mode: 'Read-only mode (no money moves at all)', pause_copy_trading: 'Pause copy trading' };

/* ---------------- Phase 9: support, invites, partners, copy trading ---------------- */
/** How staff see a customer in support screens: masked email unless their role may see personal data. */
export async function customerLabels(s: Services, staff: Staff, ids: string[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x) => UUID.test(x)))];
  if (!list.length) return new Map();
  const rows = await s.query(`SELECT id, email FROM users WHERE id = ANY($1::uuid[])`, [list]);
  const full = can(staff, 'customers.personal');
  return new Map(rows.map((r) => [String(r.id), full ? String(r.email) : maskEmail(String(r.email))]));
}

/** Copy trading overview (read only): strategies with their copies and money. */
export async function copyOverview(s: Services) {
  const strategies = await s.query(
    `SELECT st.id, st.name, st.status, st.currency, st.commission_bp, st.user_id, st.created_at,
            (SELECT count(*) FROM investments i WHERE i.strategy_id = st.id AND i.status = 'active') AS active,
            (SELECT coalesce(sum(b.balance), 0) FROM investments i JOIN ledger_balances b ON b.account_id = i.ledger_account_id WHERE i.strategy_id = st.id AND i.status = 'active') AS copied,
            (SELECT coalesce(sum(cs.fee_minor), 0) FROM commission_settlements cs JOIN investments i ON i.id = cs.investment_id WHERE i.strategy_id = st.id) AS fees
     FROM strategies st ORDER BY st.status, st.created_at DESC LIMIT 300`, []);
  const totals = (await s.query(
    `SELECT (SELECT count(*) FROM investments WHERE status = 'active') AS active, (SELECT count(*) FROM copy_deals) AS deals,
            (SELECT count(*) FROM investments WHERE status = 'closed' AND close_reason = 'stop_loss') AS stops`, []))[0]!;
  return {
    strategies: strategies.map((r) => ({ id: String(r.id), name: String(r.name), status: String(r.status), currency: String(r.currency), feePct: Number(r.commission_bp) / 100, ownerId: String(r.user_id),
      active: Number(r.active), copiedMinor: BigInt(String(r.copied)), feesMinor: BigInt(String(r.fees)), createdAt: new Date(String(r.created_at)).toISOString().slice(0, 10) })),
    activeCopies: Number(totals.active), copiedDeals: Number(totals.deals), stoppedByStopLoss: Number(totals.stops),
  };
}

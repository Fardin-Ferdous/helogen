/**
 * Payment settings from the Admin CMS (owner, 2026-12-08) and manual transfer deposits.
 *
 *  - PaymentSettingsRepo: the company's public deposit wallet address and the manual payment providers. Writes need an
 *    executed request an admin approved (the database checks it, migration 0023); the app only calls them from that request.
 *  - ManualProvider: bank / e-wallet transfer deposits. The customer starts a deposit, sees the company account and a
 *    short pay code, pays from their own bank or e-wallet, and enters the transaction id. Staff compare it with the
 *    company statement and approve (deposits above the limit need an admin) or reject. Only then does the
 *    normal deposit path credit the ledger (MoneyService re-reads the result from this provider).
 *    Deposit only: withdrawals to these routes need a payout process first.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { Query } from '@helogen/identity';
import type { PaymentMethod, PaymentProvider, ProviderPayment } from './psp.ts';

export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** A public EVM address, lower case; null when it is not one (or is the zero address). */
export function cleanAddress(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!ADDRESS_RE.test(s) || /^0x0{40}$/i.test(s)) return null;
  return s.toLowerCase();
}

export type ProviderKind = 'bank' | 'ewallet';
/** What the customer is told to pay into. Never a secret: these are shown to every customer who picks the method. */
export interface ProviderDetails { accountName: string; accountNumber: string; bankName?: string; branch?: string; swift?: string; routing?: string; instructions?: string }
export interface ManualProviderRow {
  id: string; code: string; kind: ProviderKind; name: string; details: ProviderDetails; currencies: string[];
  minMinor: bigint; maxMinor: bigint; processingTime: string; enabled: boolean; updatedAt: Date;
}
export interface ProviderInput { kind: ProviderKind; name: string; details: ProviderDetails; currencies: string[]; minMinor: bigint; maxMinor: bigint; processingTime: string }

const CURRENCIES = ['USD', 'EUR', 'GBP'];
const HIDDEN = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
const text = (v: unknown, min: number, max: number, re?: RegExp): string | null => {
  const s = typeof v === 'string' ? v.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  if (s.length < min || s.length > max || HIDDEN.test(s) || /[<>]/.test(s) || (re && !re.test(s))) return null;
  return s;
};
const opt = (v: unknown, max: number, re?: RegExp): string | undefined | null => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return undefined;
  return text(v, 1, max, re);
};
const minor = (v: unknown): bigint | null => {
  const s = typeof v === 'bigint' ? v.toString() : typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  return /^[1-9]\d{0,9}$/.test(s) ? BigInt(s) : null;
};

/** Checks a provider form (used for the request AND again when it is carried out). Returns the clean value or a message. */
export function cleanProvider(raw: Record<string, unknown>): ProviderInput | string {
  const kind = raw.kind === 'bank' || raw.kind === 'ewallet' ? raw.kind : null;
  if (!kind) return 'Choose bank or e-wallet.';
  const name = text(raw.name, 2, 60);
  if (!name) return 'Write a name (2 to 60 characters).';
  const d = (raw.details && typeof raw.details === 'object' ? raw.details : {}) as Record<string, unknown>;
  const accountName = text(d.accountName, 2, 80);
  const accountNumber = text(d.accountNumber, 4, 40, /^[A-Za-z0-9 +-]+$/);
  if (!accountName) return 'Write the account name.';
  if (!accountNumber) return 'Write the account or wallet number (letters, digits, spaces, + and - only).';
  const bankName = opt(d.bankName, 80), branch = opt(d.branch, 80), swift = opt(d.swift, 11, /^[A-Za-z0-9]{8,11}$/), routing = opt(d.routing, 20, /^[0-9 -]{4,20}$/), instructions = opt(d.instructions, 300);
  if (bankName === null || branch === null || instructions === null) return 'Remove special characters from the bank details.';
  if (swift === null) return 'SWIFT code: 8 or 11 letters and digits.';
  if (routing === null) return 'Routing number: digits only.';
  if (kind === 'bank' && !bankName) return 'Write the bank name.';
  const currencies = [...new Set((Array.isArray(raw.currencies) ? raw.currencies : [raw.currencies]).map((c) => String(c ?? '').toUpperCase()))].filter((c) => CURRENCIES.includes(c));
  if (!currencies.length) return 'Choose at least one currency.';
  const min = minor(raw.minMinor), max = minor(raw.maxMinor);
  if (min === null || max === null || max < min || max > 100_000_000n) return 'Check the minimum and maximum amounts.';
  const processingTime = text(raw.processingTime, 2, 60);
  if (!processingTime) return 'Write how long it usually takes (e.g. "Within 2 hours").';
  const details: ProviderDetails = { accountName, accountNumber };
  if (bankName) details.bankName = bankName;
  if (branch) details.branch = branch;
  if (swift) details.swift = swift.toUpperCase();
  if (routing) details.routing = routing;
  if (instructions) details.instructions = instructions;
  return { kind, name, details, currencies: currencies.sort(), minMinor: min, maxMinor: max, processingTime };
}

const toRow = (r: Record<string, unknown>): ManualProviderRow => ({
  id: String(r.id), code: String(r.code), kind: r.kind as ProviderKind, name: String(r.name), details: r.details as ProviderDetails,
  currencies: (r.currencies as string[]).map(String), minMinor: BigInt(String(r.min_minor)), maxMinor: BigInt(String(r.max_minor)),
  processingTime: String(r.processing_time), enabled: Boolean(r.enabled), updatedAt: r.updated_at instanceof Date ? r.updated_at : new Date(String(r.updated_at)),
});
const P_COLS = 'id, code, kind, name, details, currencies, min_minor, max_minor, processing_time, enabled, updated_at';

export class PaymentSettingsRepo {
  constructor(private readonly q: Query) {}
  async depositAddress(): Promise<{ address: string; updatedAt: Date } | null> {
    const r = (await this.q(`SELECT value, updated_at FROM payment_settings WHERE key = 'deposit_address'`, []))[0];
    return r ? { address: String(r.value), updatedAt: r.updated_at instanceof Date ? r.updated_at : new Date(String(r.updated_at)) } : null;
  }
  /** Only from an executed request an admin approved (the database refuses anything else). */
  async setDepositAddress(address: string, requestId: string): Promise<void> {
    await this.q(`INSERT INTO payment_settings (key, value, request_id) VALUES ('deposit_address', $1, $2)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, request_id = EXCLUDED.request_id`, [address, requestId]);
  }
  async providers(onlyEnabled = false): Promise<ManualProviderRow[]> {
    return (await this.q(`SELECT ${P_COLS} FROM payment_providers ${onlyEnabled ? 'WHERE enabled' : ''} ORDER BY created_at`, [])).map(toRow);
  }
  async provider(code: string): Promise<ManualProviderRow | null> {
    if (typeof code !== 'string' || !/^mn_[a-z0-9]{8,20}$/.test(code)) return null;
    const r = (await this.q(`SELECT ${P_COLS} FROM payment_providers WHERE code = $1`, [code]))[0];
    return r ? toRow(r) : null;
  }
  /** Add or edit (same code), from an executed request an admin approved. Editing keeps the on/off state. */
  async saveProvider(code: string, p: ProviderInput, requestId: string): Promise<void> {
    // Edit first, add when there is none (separate statements: the database checks an "add" and an "edit" differently).
    const args = [code, p.kind, p.name, JSON.stringify(p.details), p.currencies, p.minMinor.toString(), p.maxMinor.toString(), p.processingTime, requestId];
    const edited = await this.q(`UPDATE payment_providers SET kind = $2, name = $3, details = $4::jsonb, currencies = $5::text[], min_minor = $6::bigint,
      max_minor = $7::bigint, processing_time = $8, request_id = $9 WHERE code = $1 RETURNING code`, args);
    if (edited.length) return;
    await this.q(`INSERT INTO payment_providers (code, kind, name, details, currencies, min_minor, max_minor, processing_time, request_id)
      VALUES ($1, $2, $3, $4::jsonb, $5::text[], $6::bigint, $7::bigint, $8, $9)`, args);
  }
  async setProviderEnabled(code: string, enabled: boolean, requestId: string): Promise<boolean> {
    return (await this.q(`UPDATE payment_providers SET enabled = $2, request_id = $3 WHERE code = $1 RETURNING code`, [code, enabled, requestId])).length === 1;
  }
}

export function newProviderCode(): string { return `mn_${randomBytes(6).toString('hex')}`; }

export interface ManualCheckout {
  ref: string; depositId: string; userId: string; status: 'waiting' | 'submitted' | 'succeeded' | 'failed' | 'cancelled';
  providerName: string; kind: ProviderKind; details: ProviderDetails; payCode: string; payerReference: string | null;
  amountMinor: bigint; currency: string; processingTime: string; failureReason: string | null; createdAt: Date;
}
export type ReviewResult = 'approved' | 'waiting_admin' | 'rejected' | 'already' | 'closed' | 'not_found';

const PAY_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I: easy to read out and type in a bank app
const payCode = () => Array.from({ length: 8 }, () => PAY_CODE_CHARS[randomInt(PAY_CODE_CHARS.length)]).join('');

/** Bank / e-wallet transfer deposits checked by staff. Methods come from the Admin CMS (cached briefly). */
export class ManualProvider implements PaymentProvider {
  readonly id = 'manual';
  private cache: PaymentMethod[] = [];
  private loadedAt = -Infinity;
  private loading: Promise<void> | null = null;
  private readonly settings: PaymentSettingsRepo;
  constructor(private readonly cfg: {
    query: Query;
    /** Read on every call: the admin flag switches the methods on and off at once. */
    enabled: () => boolean;
    /** Deposits above this need an admin to approve (minor units per currency). */
    secondApprovalAboveMinor: Record<string, bigint>;
    cacheMs?: number; now?: () => number;
  }) { this.settings = new PaymentSettingsRepo(cfg.query); }

  private now() { return this.cfg.now?.() ?? Date.now(); }
  private static method(p: ManualProviderRow): PaymentMethod {
    return { id: p.code, provider: 'manual', kind: p.kind === 'bank' ? 'bank' : 'ewallet', name: p.name, currencies: p.currencies, minMinor: p.minMinor, maxMinor: p.maxMinor,
      processingTime: p.processingTime, capToDeposits: false, depositOnly: true };
  }
  private load(): Promise<void> {
    this.loading ??= (async () => {
      try { this.cache = (await this.settings.providers(true)).map(ManualProvider.method); this.loadedAt = this.now(); }
      catch { /* keep the last list; the next call tries again */ }
      finally { this.loading = null; }
    })();
    return this.loading;
  }
  /** Loads the enabled providers now. A load already running may have started before a change, so wait and load again. */
  async refresh(): Promise<void> {
    if (this.loading) await this.loading;
    return this.load();
  }
  get methods(): readonly PaymentMethod[] {
    if (this.now() - this.loadedAt > (this.cfg.cacheMs ?? 15_000)) void this.load();
    return this.cfg.enabled() ? this.cache : [];
  }

  async createCheckout(p: { depositId: string; amountMinor: bigint; currency: string; method: string }) {
    if (!this.cfg.enabled()) throw new Error('manual deposits are off');
    // Read again now: a provider switched off a moment ago is never used for a new deposit.
    const prov = await this.settings.provider(p.method);
    if (!prov || !prov.enabled || !prov.currencies.includes(p.currency) || p.amountMinor < prov.minMinor || p.amountMinor > prov.maxMinor) throw new Error('manual method not available');
    const limit = this.cfg.secondApprovalAboveMinor[p.currency] ?? 100_000n;
    const details = { ...prov.details, providerName: prov.name, kind: prov.kind, processingTime: prov.processingTime };
    for (let i = 0; i < 10; i++) {
      const ref = `mn_${randomBytes(12).toString('hex')}`;
      const rows = await this.cfg.query(
        `INSERT INTO manual_payments (ref, deposit_id, provider_code, pay_code, details, approvals_needed) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT DO NOTHING RETURNING ref`, [ref, p.depositId, prov.code, payCode(), JSON.stringify(details), p.amountMinor > limit ? 2 : 1]);
      if (rows.length === 1) return { providerRef: ref, redirectUrl: `/pay/bank/${ref}` };
      const same = await this.cfg.query(`SELECT ref FROM manual_payments WHERE deposit_id = $1`, [p.depositId]);
      if (same[0]) return { providerRef: String(same[0].ref), redirectUrl: `/pay/bank/${String(same[0].ref)}` };
    }
    throw new Error('could not make a pay code');
  }

  /** The checkout with its deposit (the caller checks it belongs to the signed-in customer via `userId`). */
  async checkout(ref: string): Promise<ManualCheckout | null> {
    if (typeof ref !== 'string' || !/^mn_[0-9a-f]{24}$/.test(ref)) return null;
    const r = (await this.cfg.query(
      `SELECT m.ref, m.deposit_id, m.status, m.details, m.pay_code, m.payer_reference, m.failure_reason, m.created_at, d.user_id, d.amount_minor, d.currency
       FROM manual_payments m JOIN deposits d ON d.id = m.deposit_id WHERE m.ref = $1`, [ref]))[0];
    if (!r) return null;
    const det = r.details as ProviderDetails & { providerName: string; kind: ProviderKind; processingTime: string };
    const { providerName, kind, processingTime, ...details } = det;
    return { ref: String(r.ref), depositId: String(r.deposit_id), userId: String(r.user_id), status: r.status as ManualCheckout['status'], providerName, kind, details, processingTime,
      payCode: String(r.pay_code), payerReference: (r.payer_reference as string) ?? null, amountMinor: BigInt(String(r.amount_minor)), currency: String(r.currency).trim(),
      failureReason: (r.failure_reason as string) ?? null, createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)) };
  }

  /** The customer says they paid: their bank or e-wallet transaction id. Only the owner of the deposit, only once. */
  async submit(userId: string, ref: string, payerReference: unknown): Promise<'ok' | 'reference' | 'closed' | 'not_found'> {
    const c = await this.checkout(ref);
    if (!c || c.userId !== userId) return 'not_found';
    const pr = text(payerReference, 3, 80, /^[A-Za-z0-9 .\-_/#:]+$/);
    if (!pr) return 'reference';
    const rows = await this.cfg.query(
      `UPDATE manual_payments m SET status = 'submitted', payer_reference = $2, submitted_at = now()
       FROM deposits d WHERE m.ref = $1 AND m.status = 'waiting' AND d.id = m.deposit_id AND d.status = 'pending' AND d.user_id = $3 RETURNING m.ref`, [ref, pr, userId]);
    return rows.length === 1 ? 'ok' : 'closed';
  }

  /** Customer cancel: only before they said they paid. */
  async cancelPayment(ref: string): Promise<boolean> {
    return (await this.cfg.query(`UPDATE manual_payments SET status = 'cancelled', decided_at = now() WHERE ref = $1 AND status = 'waiting' RETURNING ref`, [ref])).length === 1;
  }

  /**
   * A staff vote. Approve only after the customer submitted the transaction id; a staff member votes once. Up to the
   * limit one approval (finance or admin) is enough; above it (approvals_needed = 2) an ADMIN must approve (owner,
   * 2026-12-13; the database checks it). Reject closes it at once. The caller then settles the deposit.
   */
  async review(staffId: string, ref: string, vote: 'approve' | 'reject', note: string | null): Promise<ReviewResult> {
    const c = await this.checkout(ref);
    if (!c) return 'not_found';
    if (vote === 'approve' && c.status !== 'submitted') return 'closed';
    if (vote === 'reject' && c.status !== 'submitted' && c.status !== 'waiting') return 'closed';
    try {
      await this.cfg.query(`INSERT INTO manual_payment_reviews (ref, staff_id, vote, note) VALUES ($1, $2, $3, $4)`, [ref, staffId, vote, note]);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === '23505') return 'already';
      if (code === '23503' || code === '22P02') return 'not_found'; // not a staff member
      throw e;
    }
    if (vote === 'reject') {
      const rows = await this.cfg.query(`UPDATE manual_payments SET status = 'failed', decided_at = now(), failure_reason = $2 WHERE ref = $1 AND status IN ('waiting', 'submitted') RETURNING ref`,
        [ref, (note ?? 'Payment not received').slice(0, 200)]);
      return rows.length === 1 ? 'rejected' : 'closed';
    }
    const rows = await this.cfg.query(
      `UPDATE manual_payments m SET status = 'succeeded', decided_at = now() WHERE m.ref = $1 AND m.status = 'submitted'
         AND EXISTS (SELECT 1 FROM manual_payment_reviews v JOIN staff_users s ON s.id = v.staff_id
                     WHERE v.ref = m.ref AND v.vote = 'approve' AND v.created_at >= m.submitted_at
                       AND (m.approvals_needed = 1 OR (s.status = 'active' AND 'admin' = ANY (s.roles)))) RETURNING m.ref`, [ref]);
    return rows.length === 1 ? 'approved' : 'waiting_admin';
  }

  async getPayment(ref: string): Promise<ProviderPayment | null> {
    const c = await this.checkout(ref);
    if (!c) return null;
    const status = c.status === 'succeeded' ? 'succeeded' : c.status === 'failed' || c.status === 'cancelled' ? 'failed' : 'pending';
    return { ref: c.ref, status, amountMinor: c.amountMinor, currency: c.currency, route: c.providerName.slice(0, 80), payerFingerprint: null };
  }

  async createPayout(): Promise<{ providerRef: string }> { throw new Error('manual methods are deposit only'); }
  async getPayout() { return null; }
  verifyWebhook() { return null; }
}

/* ------------------------------------------------------------------ */
/* Staff deposit list (Admin CMS). Read only; filters are checked here. */
/* ------------------------------------------------------------------ */
export interface StaffDepositFilter { status?: string; method?: string; customer?: string; from?: string; to?: string; limit?: number }
export interface StaffDepositRow {
  id: string; userId: string; email: string; amountMinor: bigint; currency: string; provider: string; method: string; status: string; providerRef: string | null;
  createdAt: Date; confirmedAt: Date | null; failureReason: string | null;
  manual: { ref: string; status: string; payCode: string; payerReference: string | null; approvalsNeeded: number; approvers: string[]; providerName: string } | null;
}
const DEP_STATUSES = ['created', 'pending', 'confirmed', 'failed', 'cancelled', 'review'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Newest first. `status=review` = manual deposits waiting for a staff decision. Customer: email part or id. */
export async function staffDeposits(q: Query, f: StaffDepositFilter): Promise<StaffDepositRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (f.status && DEP_STATUSES.includes(f.status)) {
    if (f.status === 'review') where.push(`m.status = 'submitted'`);
    else add('d.status = ?', f.status);
  }
  if (f.method === 'manual' || f.method === 'onchain') add('d.provider = ?', f.method);
  else if (f.method && /^[a-z][a-z0-9_]{1,30}$/.test(f.method)) add('d.method = ?', f.method);
  const cust = (f.customer ?? '').trim().toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(cust)) add('d.user_id = ?::uuid', cust);
  else if (cust.length >= 3 && cust.length <= 254) add(`u.email ILIKE ? ESCAPE '\\'`, `%${cust.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  if (f.from && DAY.test(f.from) && !Number.isNaN(Date.parse(f.from))) add('d.created_at >= ?::date', f.from);
  if (f.to && DAY.test(f.to) && !Number.isNaN(Date.parse(f.to))) add(`d.created_at < (?::date + interval '1 day')`, f.to);
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 100), 1), 500);
  const rows = await q(
    `SELECT d.id, d.user_id, u.email, d.amount_minor, d.currency, d.provider, d.method, d.status, d.provider_ref, d.created_at, d.confirmed_at, coalesce(m.failure_reason, d.failure_reason) AS failure_reason,
            m.ref AS m_ref, m.status AS m_status, m.pay_code, m.payer_reference, m.approvals_needed, m.details ->> 'providerName' AS m_name,
            coalesce((SELECT array_agg(v.staff_id::text ORDER BY v.created_at) FROM manual_payment_reviews v WHERE v.ref = m.ref AND v.vote = 'approve'), '{}') AS approvers
     FROM deposits d JOIN users u ON u.id = d.user_id LEFT JOIN manual_payments m ON m.deposit_id = d.id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY d.created_at DESC LIMIT ${limit}`, args);
  return rows.map((r) => ({
    id: String(r.id), userId: String(r.user_id), email: String(r.email), amountMinor: BigInt(String(r.amount_minor)), currency: String(r.currency).trim(), provider: String(r.provider),
    method: String(r.method), status: String(r.status), providerRef: (r.provider_ref as string) ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)), confirmedAt: r.confirmed_at ? new Date(String(r.confirmed_at instanceof Date ? r.confirmed_at.toISOString() : r.confirmed_at)) : null,
    failureReason: (r.failure_reason as string) ?? null,
    manual: r.m_ref ? { ref: String(r.m_ref), status: String(r.m_status), payCode: String(r.pay_code), payerReference: (r.payer_reference as string) ?? null,
      approvalsNeeded: Number(r.approvals_needed), approvers: (r.approvers as string[]).map(String), providerName: String(r.m_name ?? '') } : null,
  }));
}

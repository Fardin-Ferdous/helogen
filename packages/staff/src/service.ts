/**
 * Back office: staff sign-in (passkeys only, device-bound keys), sessions, roles, admin approvals,
 * and the audit trail. Every action is written to the hash-chained audit log.
 *
 * Admin approval (owner, 2026-12-13): a request is executed only after an ACTIVE ADMIN says yes; an admin's own
 * request is approved by them as they ask. The database enforces it too (approval triggers, migration 0053), so a
 * bug or a direct SQL call cannot skip it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { verifyRegistration, verifyAssertion, verifyPassword, LIMITS, type RateLimiter, type RelyingParty } from '@helogen/identity';
import { StaffRepo, isUuid, type Staff, type ApprovalRequest } from './repo.ts';
import { APPROVAL_RULES, COMPLIANCE_SECTIONS, CUSTOMER_ACTIONS, MAX_ADJUSTMENT_MINOR, PERMISSIONS, ROLES, STAFF_SESSION, SWITCH_HOURS, SWITCH_KEYS, EXPORT_MINUTES, isCustomerAction, type ApprovalKind, type CustomerAction, type Permission, type Role, type SwitchKey } from './config.ts';

/** Money actions the back office may take (wired to MoneyService / LedgerRepo by the app). */
export interface MoneyOps {
  approveWithdrawal(staffId: string, withdrawalId: string): Promise<{ ok: boolean; approved?: boolean }>;
  rejectWithdrawal(staffId: string, withdrawalId: string, reason: string): Promise<{ ok: boolean }>;
  adjust(a: { requestId: string; userId: string; accountId: string; amountMinor: bigint }): Promise<'ok' | 'done' | 'not_found' | 'insufficient'>;
}
/** Payment settings the back office may change (wired to the money package by the app). Writes run only from an executed request. */
export interface PaymentOps {
  cleanAddress(v: unknown): string | null;
  /** The clean provider (amounts as minor-unit strings) or a message saying what to fix. */
  cleanProvider(raw: Record<string, unknown>): Record<string, unknown> | string;
  newCode(): string;
  providerExists(code: string): Promise<boolean>;
  setDepositAddress(address: string, requestId: string): Promise<void>;
  saveProvider(code: string, p: Record<string, unknown>, requestId: string): Promise<void>;
  setProviderEnabled(code: string, enabled: boolean, requestId: string): Promise<boolean>;
}
/**
 * Trading and pricing settings (account types, pricing groups, ...). One handler per section, wired by the app.
 * clean() turns a staff form into the FULL rows to write plus a one-line summary for the approver, or says what to fix.
 * apply() writes exactly those rows; it runs only from an executed request, and the database compares every row to it.
 */
export interface SettingsOps {
  clean(section: string, raw: Record<string, unknown>): Promise<{ rows: Record<string, unknown>[]; summary: string } | string | null>;
  apply(section: string, rows: Record<string, unknown>[], requestId: string): Promise<Record<string, unknown>>;
}
/** One settings section (its own package builds it). */
export interface SettingsSection {
  clean(raw: Record<string, unknown>): Promise<{ rows: Record<string, unknown>[]; summary: string } | string | null>;
  apply(rows: Record<string, unknown>[], requestId: string): Promise<Record<string, unknown>>;
}
/** Joins the sections into the SettingsOps StaffService needs. An unknown section is refused. */
export function settingsOps(sections: Record<string, SettingsSection>): SettingsOps {
  const get = (name: string) => (Object.prototype.hasOwnProperty.call(sections, name) ? sections[name] : undefined);
  return {
    clean: async (name, raw) => (await get(name)?.clean(raw)) ?? null,
    apply: async (name, rows, requestId) => {
      const s = get(name);
      if (!s) throw new Error(`unknown settings section ${name}`);
      return s.apply(rows, requestId);
    },
  };
}
/**
 * Dealing desk (Step 8), wired by the admin app. describe() says which open trade a request is about (null = not open);
 * close() closes it at the market price; it runs only from an executed request and throws when there is no price yet
 * (so the request can be run again).
 */
export interface PositionOps {
  describe(positionId: string): Promise<{ ticket: string; symbol: string; side: string; lots: string; account: string; kind: string } | null>;
  close(positionId: string, requestId: string, requestedBy: string): Promise<Record<string, unknown>>;
}
/**
 * API integrations (owner, 2026-12-12), wired by the admin app. clean() checks what an admin typed, stores it ENCRYPTED
 * as a draft and returns the request payload (draft id + masked summary only: never a key), or says what to fix.
 * apply() writes the approved draft / on-off / clear; it runs only from an executed request.
 */
export interface IntegrationOps {
  clean(raw: Record<string, unknown>, staffId: string): Promise<Record<string, unknown> | string | null>;
  apply(payload: Record<string, unknown>, requestId: string): Promise<Record<string, unknown>>;
}
/**
 * Production readiness sign-offs (owner's final brief, 2026-12-12), wired by the admin app. clean() checks the section
 * needs outside proof and returns { action, category, name, evidence } or what to fix; apply() records the sign-off
 * (or its withdrawal) once, only from an executed request (the database checks it again).
 */
export interface ReadinessOps {
  clean(raw: Record<string, unknown>, staffId: string): Promise<Record<string, unknown> | string | null>;
  apply(payload: Record<string, unknown>, requestId: string): Promise<Record<string, unknown>>;
}
/**
 * Customer controls (owner, 2026-12-15), wired by the admin app to identity, accounts and copy trading. check() looks at
 * the customer (and the account or strategy) NOW and returns the one line the approver reads, or what to fix. apply()
 * carries it out; it runs only from an executed request and is safe to run twice. A change that cannot happen any
 * more (the account was archived meanwhile) comes back as { done: false, reason }; a passing fault throws, so an admin
 * can run the request again.
 */
export interface CustomerTarget { customerId: string; accountId?: string; strategyId?: string; leverage?: number }
export interface CustomerOps {
  check(action: CustomerAction, target: CustomerTarget): Promise<{ summary: string } | string>;
  apply(action: CustomerAction, target: CustomerTarget, requestId: string): Promise<Record<string, unknown>>;
}
export interface StaffConfig {
  repo: StaffRepo;
  rp: RelyingParty;
  money: MoneyOps;
  payments?: PaymentOps;
  settings?: SettingsOps;
  positions?: PositionOps;
  integrations?: IntegrationOps;
  readiness?: ReadinessOps;
  customers?: CustomerOps;
  /** Production: only device-bound keys (not synced passkeys); optional allow-list of key models. */
  hardwareOnly: boolean;
  allowedAaguids?: readonly string[];
  /** Development only: sign-in links in the log. Production refuses to start with it on. */
  devLogin: boolean;
  /** Email + password sign-in (development only for now; production keeps the security key). */
  passwordLogin?: boolean;
  /** Counts sign-in tries (per email and per network address). */
  limiter?: RateLimiter;
  now?: () => number;
}

export const STAFF_MESSAGES = {
  denied: 'You do not have permission for this.',
  link: 'This link is not valid any more. Ask an admin for a new one.',
  passkey: 'That security key did not work. Try again.',
  hardware: 'Use a hardware security key. Synced passkeys are not allowed for staff.',
  model: 'This security key model is not approved.',
  reason: 'Write a reason (5 to 500 characters).',
  invalid: 'Check the details and try again.',
  self: 'Ask another admin to change your own access.',
  own: 'Only an admin can approve this.',
  closed: 'This request is no longer open.',
  already: 'You already voted on this request.',
  tooBig: 'Adjustments above 10,000.00 are not allowed in one step.',
  notFound: 'Not found.',
  login: 'Email or password is not right. Try again.',
  slow: 'Too many tries. Wait 15 minutes, then try again.',
  off: 'Password sign-in is off. Use your security key.',
} as const;
type Fail<C extends string> = { ok: false; code: C; message: string };
const fail = <C extends string>(code: C, message: string): Fail<C> => ({ ok: false, code, message });

// A real scrypt hash of a random value: checked for unknown emails so every try takes the same time.
const DUMMY_HASH = 'scrypt$1$131072$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const token = () => randomBytes(32).toString('base64url');

export function can(staff: Pick<Staff, 'roles' | 'status'>, perm: Permission): boolean {
  return staff.status === 'active' && (PERMISSIONS[perm] as readonly Role[]).some((r) => staff.roles.includes(r));
}
const hasRole = (staff: Pick<Staff, 'roles'>, list: readonly Role[]) => list.some((r) => staff.roles.includes(r));
const goodReason = (r: unknown): r is string => typeof r === 'string' && r.trim().length >= 5 && r.trim().length <= 500;

export class StaffService {
  private readonly now: () => number;
  constructor(private readonly cfg: StaffConfig) { this.now = cfg.now ?? Date.now; }
  get repo() { return this.cfg.repo; }

  audit(actor: string | null, action: string, target: string | null, details: Record<string, unknown> = {}, ip: string | null = null) {
    return this.cfg.repo.audit(actor, action, target, details, ip);
  }

  /* ================= Staff accounts ================= */

  /** Command line (bootstrap) only: creates an invited staff member and returns a one-time enrolment token. */
  async createFromCli(p: { email: string; name: string; roles: Role[] }): Promise<{ staff: Staff; enrollToken: string } | 'exists' | 'invalid'> {
    const email = p.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !p.name.trim() || !p.roles.length || !p.roles.every((r) => (ROLES as readonly string[]).includes(r))) return 'invalid';
    const s = await this.cfg.repo.create({ email, name: p.name.trim().slice(0, 80), roles: [...new Set(p.roles)] });
    if (s === 'exists') return 'exists';
    const t = token();
    await this.cfg.repo.addToken(s.id, hash(t), 'enroll', new Date(this.now() + STAFF_SESSION.enrollMs));
    await this.audit(null, 'staff.created', s.id, { roles: s.roles, by: 'command-line' });
    return { staff: s, enrollToken: t };
  }

  /** An admin may send an enrolment link only to someone invited who has no key yet (never to take over an account). */
  async enrollLink(admin: Staff, staffId: string): Promise<{ ok: true; token: string } | Fail<'denied' | 'not_found'>> {
    if (!can(admin, 'staff.manage')) return fail('denied', STAFF_MESSAGES.denied);
    const s = await this.cfg.repo.byId(staffId);
    if (!s || s.status !== 'invited' || (await this.cfg.repo.passkeyCount(s.id)) > 0) return fail('not_found', STAFF_MESSAGES.notFound);
    const t = token();
    await this.cfg.repo.addToken(s.id, hash(t), 'enroll', new Date(this.now() + STAFF_SESSION.enrollMs));
    await this.audit(admin.id, 'staff.enroll_link', s.id);
    return { ok: true, token: t };
  }

  async enrollOptions(enrollToken: string) {
    const staffId = await this.cfg.repo.peekToken(hash(String(enrollToken)), 'enroll');
    const s = staffId ? await this.cfg.repo.byId(staffId) : null;
    if (!s || s.status !== 'invited') return fail('link', STAFF_MESSAGES.link);
    const challenge = token();
    const challengeId = await this.cfg.repo.addChallenge('enroll', challenge, s.id, new Date(this.now() + STAFF_SESSION.challengeMs));
    return {
      ok: true as const, challengeId, challenge, rp: { id: this.cfg.rp.id, name: this.cfg.rp.name },
      user: { id: Buffer.from(s.id).toString('base64url'), name: s.email, displayName: s.name },
      // Hardware keys: cross-platform, user verification (PIN/biometric), attestation for the model allow-list.
      authenticatorSelection: { authenticatorAttachment: this.cfg.hardwareOnly ? 'cross-platform' : undefined, residentKey: 'required', userVerification: 'required' },
      attestation: this.cfg.allowedAaguids?.length ? 'direct' : 'none',
    };
  }

  async enrollVerify(enrollToken: string, challengeId: string, cred: { clientDataJSON: Buffer; attestationObject: Buffer }) {
    const t = hash(String(enrollToken));
    const staffId = await this.cfg.repo.peekToken(t, 'enroll');
    const ch = await this.cfg.repo.useChallenge(challengeId, 'enroll');
    if (!staffId || !ch || ch.staffId !== staffId) return fail('link', STAFF_MESSAGES.link);
    let reg;
    try { reg = verifyRegistration({ ...cred, expectedChallenge: ch.challenge, rp: this.cfg.rp }); } catch { return fail('passkey', STAFF_MESSAGES.passkey); }
    if (this.cfg.hardwareOnly && reg.backupEligible) { await this.audit(staffId, 'staff.enroll_refused', staffId, { why: 'synced passkey' }); return fail('hardware', STAFF_MESSAGES.hardware); }
    if (this.cfg.allowedAaguids?.length && !this.cfg.allowedAaguids.includes(reg.aaguid)) { await this.audit(staffId, 'staff.enroll_refused', staffId, { why: 'key model', aaguid: reg.aaguid }); return fail('model', STAFF_MESSAGES.model); }
    if ((await this.cfg.repo.useToken(t, 'enroll')) !== staffId) return fail('link', STAFF_MESSAGES.link); // used once, even when racing
    await this.cfg.repo.addPasskey(staffId, { credentialId: reg.credentialId, publicKey: reg.publicKeyCose.toString('base64url'), signCount: reg.signCount, aaguid: reg.aaguid });
    await this.cfg.repo.setStatus(staffId, 'active');
    await this.audit(staffId, 'staff.enrolled', staffId, { aaguid: reg.aaguid });
    return { ok: true as const };
  }

  /* ================= Sign-in ================= */

  async loginOptions() {
    const challenge = token();
    const challengeId = await this.cfg.repo.addChallenge('login', challenge, null, new Date(this.now() + STAFF_SESSION.challengeMs));
    return { challengeId, challenge, rpId: this.cfg.rp.id, userVerification: 'required' as const, timeoutMs: STAFF_SESSION.challengeMs };
  }

  async loginVerify(challengeId: string, a: { credentialId: string; clientDataJSON: Buffer; authenticatorData: Buffer; signature: Buffer }, ctx: { ip: string | null; ua: string | null }) {
    const ch = await this.cfg.repo.useChallenge(challengeId, 'login');
    const pk = typeof a.credentialId === 'string' && /^[A-Za-z0-9_-]{16,255}$/.test(a.credentialId) ? await this.cfg.repo.passkey(a.credentialId) : null;
    if (!ch || !pk) { await this.audit(null, 'staff.login_failed', null, { why: 'unknown key or challenge' }, ctx.ip); return fail('passkey', STAFF_MESSAGES.passkey); }
    let out;
    try {
      out = verifyAssertion({ ...a, expectedChallenge: ch.challenge, rp: this.cfg.rp, publicKeyCose: Buffer.from(pk.publicKey, 'base64url'), storedSignCount: pk.signCount });
    } catch (e) {
      await this.audit(pk.staffId, 'staff.login_failed', pk.staffId, { why: String((e as Error).message).slice(0, 80) }, ctx.ip);
      return fail('passkey', STAFF_MESSAGES.passkey);
    }
    if (!(await this.cfg.repo.bumpCounter(a.credentialId, pk.signCount, out.newSignCount)) && (pk.signCount !== 0 || out.newSignCount !== 0)) return fail('passkey', STAFF_MESSAGES.passkey);
    return this.startSession(pk.staffId, ctx, 'passkey');
  }

  /**
   * Email + password, like Helogen Trader. Same answer for a wrong email and a wrong password; a dummy hash is checked
   * for unknown emails so timing does not tell them apart. 5 tries per email and 30 per network address in 15 minutes.
   * Every failure is written to the audit log. Off unless `passwordLogin` (development only for now).
   */
  async passwordLogin(email: unknown, password: unknown, ctx: { ip: string | null; ua: string | null }) {
    if (!this.cfg.passwordLogin) return fail('off', STAFF_MESSAGES.off);
    const e = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : '';
    const pw = typeof password === 'string' ? password.slice(0, 256) : '';
    if (!e || !pw) return fail('login', STAFF_MESSAGES.login);
    if (this.cfg.limiter) {
      const [a, b] = await Promise.all([this.cfg.limiter.hit(LIMITS.loginPerAccount, `staff:${e}`), this.cfg.limiter.hit(LIMITS.loginPerIp, `staff:${ctx.ip ?? 'none'}`)]);
      if (!a.allowed || !b.allowed) { await this.audit(null, 'staff.login_blocked', null, {}, ctx.ip); return fail('slow', STAFF_MESSAGES.slow); }
    }
    const s = await this.cfg.repo.byEmail(e);
    const stored = s ? await this.cfg.repo.passwordHash(s.id) : null;
    const ok = (await verifyPassword(pw, stored ?? DUMMY_HASH)).ok && stored !== null;
    if (!s || !ok || s.status === 'disabled') { await this.audit(s?.id ?? null, 'staff.login_failed', s?.id ?? 'unknown', { how: 'password' }, ctx.ip); return fail('login', STAFF_MESSAGES.login); }
    if (this.cfg.limiter) await this.cfg.limiter.clear(LIMITS.loginPerAccount, `staff:${e}`);
    if (s.status === 'invited') await this.cfg.repo.setStatus(s.id, 'active');
    return this.startSession(s.id, ctx, 'password');
  }

  /** Development only: a one-time sign-in link (the security key cannot be pressed by a test robot). */
  async devLoginLink(email: string): Promise<string | null> {
    if (!this.cfg.devLogin) return null;
    const s = await this.cfg.repo.byEmail(email.trim().toLowerCase());
    if (!s || s.status === 'disabled') return null;
    const t = token();
    await this.cfg.repo.addToken(s.id, hash(t), 'dev_login', new Date(this.now() + STAFF_SESSION.devLoginMs));
    await this.audit(s.id, 'staff.dev_login_link', s.id);
    return t;
  }
  async devLogin(t: string, ctx: { ip: string | null; ua: string | null }) {
    if (!this.cfg.devLogin) return fail('link', STAFF_MESSAGES.link);
    const staffId = await this.cfg.repo.useToken(hash(String(t)), 'dev_login');
    if (!staffId) return fail('link', STAFF_MESSAGES.link);
    const s = await this.cfg.repo.byId(staffId);
    if (s?.status === 'invited') await this.cfg.repo.setStatus(s.id, 'active'); // development: no key to enrol
    return this.startSession(staffId, ctx, 'dev-link');
  }

  private async startSession(staffId: string, ctx: { ip: string | null; ua: string | null }, how: string) {
    const s = await this.cfg.repo.byId(staffId);
    if (!s || s.status !== 'active') return fail('passkey', STAFF_MESSAGES.passkey);
    const t = token();
    await this.cfg.repo.addSession(s.id, hash(t), STAFF_SESSION.idleMs, STAFF_SESSION.maxMs, ctx.ip, ctx.ua);
    await this.audit(s.id, 'staff.login', s.id, { how }, ctx.ip);
    return { ok: true as const, token: t, staff: s };
  }

  session(t: string) { return t ? this.cfg.repo.touchSession(hash(t), STAFF_SESSION.idleMs) : Promise.resolve(null); }
  async logout(t: string, staffId: string) { await this.cfg.repo.revokeSession(hash(t)); await this.audit(staffId, 'staff.logout', staffId); }

  /* ================= Withdrawals (finance) ================= */

  async approveWithdrawal(staff: Staff, withdrawalId: string) {
    if (!can(staff, 'withdrawals.approve')) return fail('denied', STAFF_MESSAGES.denied);
    if (!isUuid(withdrawalId)) return fail('not_found', STAFF_MESSAGES.notFound);
    const r = await this.cfg.money.approveWithdrawal(staff.id, withdrawalId);
    await this.audit(staff.id, 'withdrawal.approve', withdrawalId, { result: r.ok ? (r.approved ? 'paid_out' : 'waiting_admin') : 'refused' });
    return r.ok ? { ok: true as const, approved: !!r.approved } : fail('not_found', STAFF_MESSAGES.notFound);
  }
  async rejectWithdrawal(staff: Staff, withdrawalId: string, reason: unknown) {
    if (!can(staff, 'withdrawals.approve')) return fail('denied', STAFF_MESSAGES.denied);
    if (!goodReason(reason)) return fail('reason', STAFF_MESSAGES.reason);
    if (!isUuid(withdrawalId)) return fail('not_found', STAFF_MESSAGES.notFound);
    const r = await this.cfg.money.rejectWithdrawal(staff.id, withdrawalId, reason.trim());
    await this.audit(staff.id, 'withdrawal.reject', withdrawalId, { reason: reason.trim() });
    return r.ok ? { ok: true as const } : fail('not_found', STAFF_MESSAGES.notFound);
  }

  /* ================= Admin approvals ================= */

  /** Checks a request's details per kind; returns clean payload or null. */
  private async cleanPayload(staff: Staff, kind: ApprovalKind, p: Record<string, unknown>): Promise<Record<string, unknown> | 'self' | 'tooBig' | 'denied' | { message: string } | null> {
    if (kind === 'customer_control') {
      const ops = this.cfg.customers;
      if (!ops || !isCustomerAction(p.action) || !isUuid(p.customerId)) return null;
      const action = p.action;
      if (!hasRole(staff, CUSTOMER_ACTIONS[action])) return 'denied';
      const target: CustomerTarget = { customerId: p.customerId };
      if (action === 'leverage' || action === 'archive_account' || action === 'reinstate_account') {
        if (!isUuid(p.accountId)) return null;
        target.accountId = p.accountId;
      }
      if (action === 'leverage') {
        const leverage = Number(p.leverage);
        if (!Number.isInteger(leverage) || leverage < 1 || leverage > 10_000) return null;
        target.leverage = leverage;
      }
      if (action === 'close_strategy') {
        if (!isUuid(p.strategyId)) return null;
        target.strategyId = p.strategyId;
      }
      const seen = await ops.check(action, target);
      if (typeof seen === 'string') return { message: seen };
      return { action, ...target, summary: seen.summary.slice(0, 300) };
    }
    if (kind === 'payment_settings') {
      const ops = this.cfg.payments;
      if (!ops) return null;
      if (p.action === 'set_address') { const address = ops.cleanAddress(p.address); return address ? { action: 'set_address', address } : { message: 'Enter a public wallet address: 0x and 40 letters or digits.' }; }
      if (p.action === 'add_provider' || p.action === 'edit_provider') {
        const clean = ops.cleanProvider(p);
        if (typeof clean === 'string') return { message: clean };
        let code: string;
        if (p.action === 'add_provider') code = ops.newCode();
        else if (typeof p.code === 'string' && (await ops.providerExists(p.code))) code = p.code;
        else return null;
        return { action: p.action, code, ...clean };
      }
      if ((p.action === 'enable_provider' || p.action === 'disable_provider') && typeof p.code === 'string' && (await ops.providerExists(p.code))) return { action: p.action, code: p.code };
      return null;
    }
    if (kind === 'trading_settings') {
      const ops = this.cfg.settings;
      if (!ops || typeof p.section !== 'string' || !/^[a-z_]{2,40}$/.test(p.section) || typeof p.input !== 'object' || !p.input || Array.isArray(p.input)) return null;
      const clean = await ops.clean(p.section, p.input as Record<string, unknown>);
      if (typeof clean === 'string') return { message: clean };
      if (!clean || !clean.rows.length) return null;
      return { section: p.section, summary: clean.summary.slice(0, 400), rows: clean.rows };
    }
    if (kind === 'position_close') {
      const ops = this.cfg.positions;
      if (!ops || !isUuid(p.positionId)) return null;
      const d = await ops.describe(p.positionId);
      if (!d) return { message: 'This trade is not open any more.' };
      return { positionId: p.positionId, ...d };
    }
    if (kind === 'balance_adjustment') {
      if (!isUuid(p.customerId) || !isUuid(p.accountId) || typeof p.amountMinor !== 'string' || !/^-?[1-9]\d{0,15}$/.test(p.amountMinor)) return null;
      const amt = BigInt(p.amountMinor);
      if ((amt < 0n ? -amt : amt) > MAX_ADJUSTMENT_MINOR) return 'tooBig';
      return { customerId: p.customerId, accountId: p.accountId, amountMinor: amt.toString() };
    }
    if (kind === 'integration_settings') {
      const ops = this.cfg.integrations;
      if (!ops) return null;
      const clean = await ops.clean(p, staff.id);
      return typeof clean === 'string' ? { message: clean } : clean;
    }
    if (kind === 'readiness_verify') {
      const ops = this.cfg.readiness;
      if (!ops) return null;
      const clean = await ops.clean(p, staff.id);
      return typeof clean === 'string' ? { message: clean } : clean;
    }
    if (kind === 'data_export') return isUuid(p.customerId) ? { customerId: p.customerId } : null;
    if (kind === 'kill_switch') return (SWITCH_KEYS as readonly string[]).includes(String(p.key)) && typeof p.engage === 'boolean' ? { key: p.key, engage: p.engage } : null;
    if (kind === 'role_change') {
      if (p.action === 'invite') {
        const email = String(p.email ?? '').trim().toLowerCase();
        const roles = Array.isArray(p.roles) ? [...new Set(p.roles.map(String))] : [];
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !String(p.name ?? '').trim() || !roles.length || !roles.every((r) => (ROLES as readonly string[]).includes(r))) return null;
        return { action: 'invite', email, name: String(p.name).trim().slice(0, 80), roles };
      }
      if (!isUuid(p.staffId)) return null;
      if (p.staffId === staff.id) return 'self'; // nobody asks for their own access to change
      if (p.action === 'disable' || p.action === 'enable') return { action: p.action, staffId: p.staffId };
      if (p.action === 'roles') {
        const roles = Array.isArray(p.roles) ? [...new Set(p.roles.map(String))] : [];
        return roles.length && roles.every((r) => (ROLES as readonly string[]).includes(r)) ? { action: 'roles', staffId: p.staffId, roles } : null;
      }
    }
    return null;
  }

  /**
   * Ask for a sensitive change. Finance, compliance or support: it waits for an admin's approval. An admin: the admin's
   * own approval is recorded with it and it takes effect at once (status 'executed'); the database checks both.
   */
  async request(staff: Staff, kind: ApprovalKind, payload: Record<string, unknown>, reason: unknown) {
    const rule = APPROVAL_RULES[kind];
    if (!rule || staff.status !== 'active' || !hasRole(staff, rule.request)) return fail('denied', STAFF_MESSAGES.denied);
    // Compliance asks only for partner changes; other trading settings stay with admin and finance.
    if (kind === 'trading_settings' && !hasRole(staff, ['admin', 'finance']) && !COMPLIANCE_SECTIONS.includes(String(payload?.section ?? ''))) {
      return fail('denied', STAFF_MESSAGES.denied);
    }
    if (!goodReason(reason)) return fail('reason', STAFF_MESSAGES.reason);
    const clean = await this.cleanPayload(staff, kind, payload ?? {});
    if (clean === 'self') return fail('self', STAFF_MESSAGES.self);
    if (clean === 'tooBig') return fail('too_big', STAFF_MESSAGES.tooBig);
    if (clean === 'denied') return fail('denied', STAFF_MESSAGES.denied);
    if (clean && typeof clean === 'object' && 'message' in clean && typeof clean.message === 'string' && Object.keys(clean).length === 1) return fail('invalid', clean.message);
    if (!clean) return fail('invalid', STAFF_MESSAGES.invalid);
    const id = await this.cfg.repo.createRequest({ kind, payload: clean, reason: reason.trim(), requestedBy: staff.id });
    await this.audit(staff.id, 'approval.requested', id, { kind, payload: clean });
    if (!hasRole(staff, rule.approve)) return { ok: true as const, id, status: 'pending' as const };
    // An admin's own request: their approval goes with it, and it takes effect now.
    const done = await this.vote(staff, id, 'approve');
    if (!done.ok) return done;
    return { ok: true as const, id, status: 'executed' as const, result: 'result' in done ? done.result : undefined };
  }

  /** An admin's vote (on anyone's request, their own included). An approval executes the request at once; a rejection closes it. */
  async vote(staff: Staff, requestId: string, vote: 'approve' | 'reject') {
    const req = await this.cfg.repo.request(requestId);
    if (!req) return fail('not_found', STAFF_MESSAGES.notFound);
    if (staff.status !== 'active' || !hasRole(staff, APPROVAL_RULES[req.kind].approve)) {
      await this.audit(staff.id, 'approval.vote_refused', req.id, { kind: req.kind });
      return fail('denied', STAFF_MESSAGES.own);
    }
    if (req.status !== 'pending') return fail('closed', STAFF_MESSAGES.closed);
    if (req.expiresAt.getTime() < this.now()) { await this.cfg.repo.closeRequest(req.id, 'expired', null); return fail('closed', STAFF_MESSAGES.closed); }
    const v = await this.cfg.repo.vote(req.id, staff.id, vote);
    if (v === 'duplicate') return fail('already', STAFF_MESSAGES.already);
    if (v === 'denied') { await this.audit(staff.id, 'approval.vote_refused', req.id, { kind: req.kind }); return fail('denied', STAFF_MESSAGES.own); }
    if (v === 'refused') return fail('closed', STAFF_MESSAGES.closed);
    await this.audit(staff.id, `approval.${vote}`, req.id, { kind: req.kind });
    if (vote === 'reject') { await this.cfg.repo.closeRequest(req.id, 'rejected', null); return { ok: true as const, status: 'rejected' as const }; }
    // Mark executed first: the database checks the admin's approval here. Then do it (every effect is safe to repeat).
    if (!(await this.cfg.repo.closeRequest(req.id, 'executed', null))) return fail('closed', STAFF_MESSAGES.closed);
    const result = await this.execute({ ...req, status: 'executed' }, staff);
    return { ok: true as const, status: 'executed' as const, result };
  }

  /** Runs (or re-runs) an executed request's effect and records the outcome once. */
  async execute(req: ApprovalRequest, approver: Staff): Promise<Record<string, unknown>> {
    let result: Record<string, unknown>;
    try {
      result = await this.effect(req);
    } catch (e) {
      await this.audit(approver.id, 'approval.effect_failed', req.id, { error: String((e as Error).message).slice(0, 200) });
      return { error: 'failed', retry: true };
    }
    await this.cfg.repo.setResult(req.id, result);
    await this.audit(approver.id, 'approval.executed', req.id, { kind: req.kind, result });
    return result;
  }
  /** An admin can retry an approved request whose effect did not finish (e.g. the database was briefly down). */
  async retry(staff: Staff, requestId: string) {
    const req = await this.cfg.repo.request(requestId);
    if (!req || req.status !== 'executed' || req.result) return fail('not_found', STAFF_MESSAGES.notFound);
    if (!hasRole(staff, APPROVAL_RULES[req.kind].approve)) return fail('denied', STAFF_MESSAGES.denied);
    return { ok: true as const, result: await this.execute(req, staff) };
  }

  private async effect(req: ApprovalRequest): Promise<Record<string, unknown>> {
    const p = req.payload;
    switch (req.kind) {
      case 'balance_adjustment': {
        const r = await this.cfg.money.adjust({ requestId: req.id, userId: String(p.customerId), accountId: String(p.accountId), amountMinor: BigInt(String(p.amountMinor)) });
        return { adjustment: r };
      }
      case 'kill_switch': {
        const until = p.engage ? new Date(this.now() + SWITCH_HOURS * 3_600_000) : null;
        await this.cfg.repo.setSwitch(p.key as SwitchKey, Boolean(p.engage), until, req.id);
        return { switch: p.key, engaged: Boolean(p.engage), until: until?.toISOString() ?? null };
      }
      case 'data_export': {
        const id = await this.cfg.repo.addExport(req.id, req.requestedBy, String(p.customerId), new Date(this.now() + EXPORT_MINUTES * 60_000));
        return { export: id };
      }
      case 'payment_settings': {
        const ops = this.cfg.payments;
        if (!ops) throw new Error('payments are not wired');
        if (p.action === 'set_address') { await ops.setDepositAddress(String(p.address), req.id); return { address: p.address }; }
        if (p.action === 'add_provider' || p.action === 'edit_provider') { await ops.saveProvider(String(p.code), p, req.id); return { provider: p.code, action: p.action }; }
        const ok = await ops.setProviderEnabled(String(p.code), p.action === 'enable_provider', req.id);
        return { provider: p.code, enabled: p.action === 'enable_provider', changed: ok };
      }
      case 'trading_settings': {
        const ops = this.cfg.settings;
        if (!ops) throw new Error('settings are not wired');
        return { section: p.section, ...(await ops.apply(String(p.section), p.rows as Record<string, unknown>[], req.id)) };
      }
      case 'integration_settings': {
        const ops = this.cfg.integrations;
        if (!ops) throw new Error('integrations are not wired');
        return ops.apply(p, req.id);
      }
      case 'readiness_verify': {
        const ops = this.cfg.readiness;
        if (!ops) throw new Error('readiness is not wired');
        return ops.apply(p, req.id);
      }
      case 'customer_control': {
        const ops = this.cfg.customers;
        if (!ops || !isCustomerAction(p.action)) throw new Error('customer controls are not wired');
        const target: CustomerTarget = { customerId: String(p.customerId) };
        if (typeof p.accountId === 'string') target.accountId = p.accountId;
        if (typeof p.strategyId === 'string') target.strategyId = p.strategyId;
        if (typeof p.leverage === 'number') target.leverage = p.leverage;
        return { action: p.action, ...(await ops.apply(p.action, target, req.id)) };
      }
      case 'position_close': {
        const ops = this.cfg.positions;
        if (!ops) throw new Error('the dealing desk is not wired');
        return ops.close(String(p.positionId), req.id, req.requestedBy);
      }
      case 'role_change': {
        if (p.action === 'invite') {
          const s = await this.cfg.repo.create({ email: String(p.email), name: String(p.name), roles: p.roles as Role[] });
          return s === 'exists' ? { invite: 'exists' } : { invite: s.id };
        }
        const id = String(p.staffId);
        if (p.action === 'roles') await this.cfg.repo.setRoles(id, p.roles as Role[]);
        if (p.action === 'disable') { await this.cfg.repo.setStatus(id, 'disabled'); await this.cfg.repo.revokeAll(id); }
        if (p.action === 'enable') await this.cfg.repo.setStatus(id, 'active');
        if (p.action === 'roles') await this.cfg.repo.revokeAll(id); // new access starts with a fresh sign-in
        return { staff: id, action: p.action };
      }
    }
  }

  /** Only the person who asked, once, before it expires. Returns the customer id to export. */
  async takeExport(staff: Staff, exportId: string): Promise<string | null> {
    if (!can(staff, 'exports.request')) return null;
    const customerId = await this.cfg.repo.useExport(exportId, staff.id);
    await this.audit(staff.id, customerId ? 'export.downloaded' : 'export.refused', exportId, customerId ? { customer: customerId } : {});
    return customerId;
  }

  requests(status: string | null) { return this.cfg.repo.requests(status); }
  switches() { return this.cfg.repo.switches(); }
  verifyAudit() { return this.cfg.repo.verifyAudit(); }
}

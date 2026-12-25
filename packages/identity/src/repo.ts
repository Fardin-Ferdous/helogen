/**
 * Storage for identity. One interface, two implementations:
 *  - MemoryRepo: tests and local experiments
 *  - PgRepo: PostgreSQL (db/migrations/0001_identity.sql) through any `query(sql, params)` function
 * Both pass the same contract tests. Every "use once" operation is a single atomic statement,
 * so two requests racing cannot both succeed (e.g. the same reset link or TOTP step).
 */
import { randomUUID } from 'node:crypto';

export interface User {
  id: string; email: string; country: string; locale: 'en' | 'bn'; status: 'active' | 'locked' | 'closed';
  passwordHash: string; passwordChangedAt: Date; emailVerifiedAt: Date | null; securityChangedAt: Date;
  antiPhishingCode: string | null; partnerCode: string | null; termsAcceptedAt: Date; createdAt: Date;
}
export interface Session {
  id: string; userId: string; tokenHash: string; level: 'mfa_pending' | 'full';
  createdAt: Date; lastSeenAt: Date; idleExpiresAt: Date; expiresAt: Date; reauthAt: Date | null;
  ip: string | null; userAgent: string | null; revokedAt: Date | null;
}
export type TokenPurpose = 'verify_email' | 'reset_password' | 'mfa_challenge' | 'passkey_challenge' | 'google_signup';
export interface ExternalIdentity { id: string; userId: string; provider: 'google'; subject: string; email: string; createdAt: Date }
export interface OneTimeToken {
  id: string; userId: string | null; purpose: TokenPurpose; tokenHash: string; expiresAt: Date;
  usedAt: Date | null; attempts: number; data: Record<string, unknown>;
}
export interface TotpFactor { userId: string; secretSealed: string; lastUsedStep: number; enabledAt: Date | null }
export interface Passkey {
  id: string; userId: string; credentialId: string; publicKey: Buffer; signCount: number;
  name: string; backedUp: boolean; lastUsedAt: Date | null; createdAt: Date;
}
export type LoginResult = 'success' | 'bad_password' | 'mfa_failed' | 'locked' | 'rate_limited' | 'mfa_passed';

export interface IdentityRepo {
  createUser(u: Pick<User, 'email' | 'country' | 'locale' | 'passwordHash' | 'partnerCode' | 'termsAcceptedAt'>): Promise<User | null>; // null = email taken
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  markEmailVerified(userId: string, at: Date): Promise<void>;
  setPassword(userId: string, hash: string, at: Date): Promise<void>;
  markSecurityChanged(userId: string, at: Date): Promise<void>;
  setAntiPhishingCode(userId: string, code: string | null): Promise<void>;

  createSession(s: Omit<Session, 'id' | 'createdAt' | 'lastSeenAt' | 'revokedAt' | 'reauthAt'> & { now: Date }): Promise<Session>;
  findSessionByTokenHash(tokenHash: string): Promise<Session | null>;
  touchSession(id: string, lastSeenAt: Date, idleExpiresAt: Date): Promise<void>;
  markReauth(id: string, at: Date): Promise<void>;
  revokeSession(id: string, at: Date): Promise<void>;
  /** Revokes all of a user's sessions except `keepId`. Returns how many were revoked. */
  revokeAllSessions(userId: string, at: Date, keepId?: string): Promise<number>;
  listActiveSessions(userId: string, now: Date): Promise<Session[]>;

  createToken(t: Omit<OneTimeToken, 'id' | 'usedAt' | 'attempts'>): Promise<OneTimeToken>;
  /** Atomically marks a valid, unused, unexpired token as used and returns it; otherwise null. */
  consumeToken(tokenHash: string, purpose: TokenPurpose, now: Date): Promise<OneTimeToken | null>;
  /** Reads a valid token without using it (MFA challenge before a code is checked). */
  peekToken(tokenHash: string, purpose: TokenPurpose, now: Date): Promise<OneTimeToken | null>;
  /** Atomically adds one attempt; returns the new count, or null if the token is gone. */
  addTokenAttempt(tokenHash: string): Promise<number | null>;
  /** Invalidates all unused tokens of a purpose for a user (e.g. old reset links). */
  voidTokens(userId: string, purpose: TokenPurpose, now: Date): Promise<void>;

  /** Sign in with Google: the link between a Google account ("sub") and a customer. */
  findExternalIdentity(provider: 'google', subject: string): Promise<ExternalIdentity | null>;
  findExternalIdentityOfUser(userId: string, provider: 'google'): Promise<ExternalIdentity | null>;
  /** null = this Google account or this customer already has a link (one each, enforced by the database). */
  addExternalIdentity(x: Pick<ExternalIdentity, 'userId' | 'provider' | 'subject' | 'email'>): Promise<ExternalIdentity | null>;
  removeExternalIdentity(userId: string, provider: 'google'): Promise<boolean>;
  /** The name Google gave (display only). */
  setExternalName(provider: 'google', subject: string, name: string | null): Promise<void>;
  externalName(userId: string, provider: 'google'): Promise<string | null>;

  getTotp(userId: string): Promise<TotpFactor | null>;
  upsertTotp(userId: string, secretSealed: string): Promise<void>;
  enableTotp(userId: string, at: Date, step: number): Promise<void>;
  /** Atomically records a used step only if it is newer than the last one (replay guard). */
  useTotpStep(userId: string, step: number): Promise<boolean>;
  deleteTotp(userId: string): Promise<void>;

  replaceRecoveryCodes(userId: string, hashes: string[]): Promise<void>;
  /** Atomically uses one recovery code. */
  useRecoveryCode(userId: string, hash: string, at: Date): Promise<boolean>;
  countRecoveryCodes(userId: string): Promise<number>;

  addPasskey(p: Pick<Passkey, 'userId' | 'credentialId' | 'publicKey' | 'signCount' | 'name' | 'backedUp'>): Promise<Passkey | null>; // null = credential already registered
  listPasskeys(userId: string): Promise<Passkey[]>;
  findPasskey(credentialId: string): Promise<Passkey | null>;
  /** Deletes one of the user's own passkeys; false if it is not theirs. */
  deletePasskey(userId: string, id: string): Promise<boolean>;
  /** Atomically moves the signature counter forward; false if it would go backwards. */
  advancePasskeyCounter(id: string, newCount: number, at: Date): Promise<boolean>;

  isKnownDevice(userId: string, deviceHash: string): Promise<boolean>;
  addKnownDevice(userId: string, deviceHash: string): Promise<void>;
  logLoginEvent(e: { userId: string | null; emailHash: string | null; result: LoginResult; ip: string | null; userAgent: string | null; at: Date }): Promise<void>;
  listLoginEvents(userId: string, limit: number): Promise<{ result: LoginResult; ip: string | null; userAgent: string | null; at: Date }[]>;

  enqueueEmail(dedupeKey: string, payload: Record<string, unknown>): Promise<boolean>;
}

/* ================================================================== */
/* In-memory implementation                                            */
/* ================================================================== */
export class MemoryRepo implements IdentityRepo {
  users = new Map<string, User>();
  sessions = new Map<string, Session>();
  tokens = new Map<string, OneTimeToken>();
  totp = new Map<string, TotpFactor>();
  recovery = new Map<string, { hash: string; usedAt: Date | null }[]>();
  passkeys = new Map<string, Passkey>();
  devices = new Set<string>();
  events: { userId: string | null; emailHash: string | null; result: LoginResult; ip: string | null; userAgent: string | null; at: Date }[] = [];
  outbox = new Map<string, Record<string, unknown>>();

  async createUser(u: Parameters<IdentityRepo['createUser']>[0]) {
    if ([...this.users.values()].some((x) => x.email === u.email)) return null;
    const now = new Date(u.termsAcceptedAt.getTime()); // the service clock (sign-up moment), not the machine clock
    const user: User = { id: randomUUID(), status: 'active', passwordChangedAt: now, emailVerifiedAt: null, securityChangedAt: now, antiPhishingCode: null, createdAt: now, ...u };
    this.users.set(user.id, user);
    return { ...user };
  }
  async findUserByEmail(email: string) { const u = [...this.users.values()].find((x) => x.email === email); return u ? { ...u } : null; }
  async findUserById(id: string) { const u = this.users.get(id); return u ? { ...u } : null; }
  async markEmailVerified(id: string, at: Date) { const u = this.users.get(id); if (u && !u.emailVerifiedAt) u.emailVerifiedAt = at; }
  async setPassword(id: string, hash: string, at: Date) { const u = this.users.get(id); if (u) { u.passwordHash = hash; u.passwordChangedAt = at; } }
  async markSecurityChanged(id: string, at: Date) { const u = this.users.get(id); if (u) u.securityChangedAt = at; }
  async setAntiPhishingCode(id: string, code: string | null) { const u = this.users.get(id); if (u) u.antiPhishingCode = code; }
  /* The staff panel's store (customer-security.ts: CustomerSecurityStore), in memory for tests. */
  async setStatus(id: string, from: User['status'], to: User['status']) { const u = this.users.get(id); if (!u || u.status !== from) return false; u.status = to; return true; }
  async signInState(id: string, now: Date) {
    const u = this.users.get(id);
    if (!u) return null;
    return { status: u.status, authenticator: !!this.totp.get(id)?.enabledAt, passkeys: [...this.passkeys.values()].filter((p) => p.userId === id).length,
      sessions: [...this.sessions.values()].filter((s) => s.userId === id && !s.revokedAt && s.expiresAt > now && s.idleExpiresAt > now).length };
  }
  async removeTwoStep(id: string, at: Date) {
    const authenticator = this.totp.delete(id);
    this.recovery.delete(id);
    let passkeys = 0;
    for (const [k, p] of this.passkeys) if (p.userId === id) { this.passkeys.delete(k); passkeys++; }
    for (const t of this.tokens.values()) if (t.userId === id && (t.purpose === 'mfa_challenge' || t.purpose === 'passkey_challenge') && !t.usedAt) t.usedAt = at;
    return { authenticator, passkeys };
  }
  async queueSecurityEmail(id: string, key: string, what: string) {
    const u = this.users.get(id);
    return u ? this.enqueueEmail(key, { to: u.email, template: 'security_change', locale: u.locale, antiPhishingCode: u.antiPhishingCode, vars: { what } }) : false;
  }

  async createSession(s: Parameters<IdentityRepo['createSession']>[0]) {
    const { now, ...rest } = s;
    const session: Session = { id: randomUUID(), createdAt: now, lastSeenAt: now, revokedAt: null, reauthAt: null, ...rest };
    this.sessions.set(session.id, session);
    return { ...session };
  }
  async findSessionByTokenHash(h: string) { const s = [...this.sessions.values()].find((x) => x.tokenHash === h); return s ? { ...s } : null; }
  async touchSession(id: string, last: Date, idle: Date) { const s = this.sessions.get(id); if (s) { s.lastSeenAt = last; s.idleExpiresAt = idle; } }
  async markReauth(id: string, at: Date) { const s = this.sessions.get(id); if (s) s.reauthAt = at; }
  async revokeSession(id: string, at: Date) { const s = this.sessions.get(id); if (s && !s.revokedAt) s.revokedAt = at; }
  async revokeAllSessions(userId: string, at: Date, keepId?: string) {
    let n = 0;
    for (const s of this.sessions.values()) if (s.userId === userId && !s.revokedAt && s.id !== keepId) { s.revokedAt = at; n++; }
    return n;
  }
  async listActiveSessions(userId: string, now: Date) {
    return [...this.sessions.values()].filter((s) => s.userId === userId && !s.revokedAt && s.expiresAt > now && s.idleExpiresAt > now).map((s) => ({ ...s }));
  }

  async createToken(t: Parameters<IdentityRepo['createToken']>[0]) {
    const tok: OneTimeToken = { id: randomUUID(), usedAt: null, attempts: 0, ...t };
    this.tokens.set(tok.tokenHash, tok);
    return { ...tok };
  }
  async consumeToken(h: string, purpose: TokenPurpose, now: Date) {
    const t = this.tokens.get(h);
    if (!t || t.purpose !== purpose || t.usedAt || t.expiresAt <= now) return null;
    t.usedAt = now;
    return { ...t };
  }
  async peekToken(h: string, purpose: TokenPurpose, now: Date) {
    const t = this.tokens.get(h);
    return t && t.purpose === purpose && !t.usedAt && t.expiresAt > now ? { ...t } : null;
  }
  async addTokenAttempt(h: string) { const t = this.tokens.get(h); if (!t || t.usedAt) return null; t.attempts++; return t.attempts; }
  async voidTokens(userId: string, purpose: TokenPurpose, now: Date) {
    for (const t of this.tokens.values()) if (t.userId === userId && t.purpose === purpose && !t.usedAt) t.usedAt = now;
  }

  identities = new Map<string, ExternalIdentity>();
  async findExternalIdentity(provider: 'google', subject: string) { const x = [...this.identities.values()].find((i) => i.provider === provider && i.subject === subject); return x ? { ...x } : null; }
  async findExternalIdentityOfUser(userId: string, provider: 'google') { const x = [...this.identities.values()].find((i) => i.provider === provider && i.userId === userId); return x ? { ...x } : null; }
  async addExternalIdentity(x: Pick<ExternalIdentity, 'userId' | 'provider' | 'subject' | 'email'>) {
    if ([...this.identities.values()].some((i) => i.provider === x.provider && (i.subject === x.subject || i.userId === x.userId))) return null;
    const row: ExternalIdentity = { id: randomUUID(), createdAt: new Date(), ...x };
    this.identities.set(row.id, row);
    return { ...row };
  }
  async removeExternalIdentity(userId: string, provider: 'google') {
    const x = [...this.identities.values()].find((i) => i.provider === provider && i.userId === userId);
    return x ? this.identities.delete(x.id) : false;
  }
  names = new Map<string, string | null>();
  async setExternalName(provider: 'google', subject: string, name: string | null) {
    const x = [...this.identities.values()].find((i) => i.provider === provider && i.subject === subject);
    if (x) this.names.set(x.id, name);
  }
  async externalName(userId: string, provider: 'google') {
    const x = [...this.identities.values()].find((i) => i.provider === provider && i.userId === userId);
    return x ? this.names.get(x.id) ?? null : null;
  }
  async getTotp(id: string) { const t = this.totp.get(id); return t ? { ...t } : null; }
  async upsertTotp(id: string, sealed: string) { this.totp.set(id, { userId: id, secretSealed: sealed, lastUsedStep: 0, enabledAt: null }); }
  async enableTotp(id: string, at: Date, step: number) { const t = this.totp.get(id); if (t) { t.enabledAt = at; t.lastUsedStep = Math.max(t.lastUsedStep, step); } }
  async useTotpStep(id: string, step: number) { const t = this.totp.get(id); if (!t || step <= t.lastUsedStep) return false; t.lastUsedStep = step; return true; }
  async deleteTotp(id: string) { this.totp.delete(id); }

  async replaceRecoveryCodes(id: string, hashes: string[]) { this.recovery.set(id, hashes.map((hash) => ({ hash, usedAt: null }))); }
  async useRecoveryCode(id: string, hash: string, at: Date) {
    const c = this.recovery.get(id)?.find((x) => x.hash === hash && !x.usedAt);
    if (!c) return false;
    c.usedAt = at;
    return true;
  }
  async countRecoveryCodes(id: string) { return this.recovery.get(id)?.filter((c) => !c.usedAt).length ?? 0; }

  async addPasskey(p: Parameters<IdentityRepo['addPasskey']>[0]) {
    if ([...this.passkeys.values()].some((x) => x.credentialId === p.credentialId)) return null;
    const pk: Passkey = { id: randomUUID(), lastUsedAt: null, createdAt: new Date(), ...p };
    this.passkeys.set(pk.id, pk);
    return { ...pk };
  }
  async listPasskeys(userId: string) { return [...this.passkeys.values()].filter((p) => p.userId === userId).map((p) => ({ ...p })); }
  async findPasskey(credId: string) { const p = [...this.passkeys.values()].find((x) => x.credentialId === credId); return p ? { ...p } : null; }
  async deletePasskey(userId: string, id: string) { const p = this.passkeys.get(id); if (!p || p.userId !== userId) return false; this.passkeys.delete(id); return true; }
  async advancePasskeyCounter(id: string, n: number, at: Date) {
    const p = this.passkeys.get(id);
    if (!p || (n !== 0 && n <= p.signCount)) return false;
    p.signCount = n; p.lastUsedAt = at;
    return true;
  }

  async isKnownDevice(u: string, d: string) { return this.devices.has(`${u}:${d}`); }
  async addKnownDevice(u: string, d: string) { this.devices.add(`${u}:${d}`); }
  async logLoginEvent(e: Parameters<IdentityRepo['logLoginEvent']>[0]) { this.events.push({ ...e }); }
  async listLoginEvents(userId: string, limit: number) {
    return this.events.map((e, i) => ({ e, i })).filter(({ e }) => e.userId === userId).sort((a, b) => +b.e.at - +a.e.at || b.i - a.i)
      .slice(0, limit).map(({ e: { result, ip, userAgent, at } }) => ({ result, ip, userAgent, at }));
  }
  async enqueueEmail(key: string, payload: Record<string, unknown>) { if (this.outbox.has(key)) return false; this.outbox.set(key, payload); return true; }
}

/* ================================================================== */
/* PostgreSQL implementation                                           */
/* ================================================================== */
export type Query = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const d = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const dn = (v: unknown): Date | null => (v === null || v === undefined ? null : d(v));
const buf = (v: unknown): Buffer => (Buffer.isBuffer(v) ? v : Buffer.from(String(v).replace(/^\\x/, ''), 'hex'));
const n = (v: unknown): number => Number(v);

const USER_COLS = 'id, email, country, locale, status, password_hash, password_changed_at, email_verified_at, security_changed_at, anti_phishing_code, partner_code, terms_accepted_at, created_at';
const toUser = (r: Record<string, unknown>): User => ({
  id: String(r.id), email: String(r.email), country: String(r.country), locale: r.locale as User['locale'], status: r.status as User['status'],
  passwordHash: String(r.password_hash), passwordChangedAt: d(r.password_changed_at), emailVerifiedAt: dn(r.email_verified_at),
  securityChangedAt: d(r.security_changed_at), antiPhishingCode: (r.anti_phishing_code as string) ?? null, partnerCode: (r.partner_code as string) ?? null,
  termsAcceptedAt: d(r.terms_accepted_at), createdAt: d(r.created_at),
});
const SESSION_COLS = 'id, user_id, token_hash, level, created_at, last_seen_at, idle_expires_at, expires_at, reauth_at, host(ip) AS ip, user_agent, revoked_at';
const toSession = (r: Record<string, unknown>): Session => ({
  id: String(r.id), userId: String(r.user_id), tokenHash: String(r.token_hash), level: r.level as Session['level'],
  createdAt: d(r.created_at), lastSeenAt: d(r.last_seen_at), idleExpiresAt: d(r.idle_expires_at), expiresAt: d(r.expires_at),
  reauthAt: dn(r.reauth_at), ip: (r.ip as string) ?? null, userAgent: (r.user_agent as string) ?? null, revokedAt: dn(r.revoked_at),
});
const TOKEN_COLS = 'id, user_id, purpose, token_hash, expires_at, used_at, attempts, data';
const toToken = (r: Record<string, unknown>): OneTimeToken => ({
  id: String(r.id), userId: (r.user_id as string) ?? null, purpose: r.purpose as TokenPurpose, tokenHash: String(r.token_hash),
  expiresAt: d(r.expires_at), usedAt: dn(r.used_at), attempts: n(r.attempts),
  data: (typeof r.data === 'string' ? JSON.parse(r.data) : r.data) as Record<string, unknown>,
});
const PASSKEY_COLS = 'id, user_id, credential_id, public_key, sign_count, name, backed_up, last_used_at, created_at';
const toPasskey = (r: Record<string, unknown>): Passkey => ({
  id: String(r.id), userId: String(r.user_id), credentialId: String(r.credential_id), publicKey: buf(r.public_key), signCount: n(r.sign_count),
  name: String(r.name), backedUp: r.backed_up === true || r.backed_up === 't', lastUsedAt: dn(r.last_used_at), createdAt: d(r.created_at),
});

export class PgRepo implements IdentityRepo {
  constructor(private readonly q: Query) {}
  private async one<T>(sql: string, p: unknown[], map: (r: Record<string, unknown>) => T): Promise<T | null> {
    const rows = await this.q(sql, p);
    return rows[0] ? map(rows[0]) : null;
  }

  createUser(u: Parameters<IdentityRepo['createUser']>[0]) {
    return this.one(
      `INSERT INTO users (email, country, locale, password_hash, partner_code, terms_accepted_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLS}`,
      [u.email, u.country, u.locale, u.passwordHash, u.partnerCode, u.termsAcceptedAt], toUser);
  }
  findUserByEmail(email: string) { return this.one(`SELECT ${USER_COLS} FROM users WHERE email = $1`, [email], toUser); }
  findUserById(id: string) { return this.one(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id], toUser); }
  async markEmailVerified(id: string, at: Date) { await this.q(`UPDATE users SET email_verified_at = $2 WHERE id = $1 AND email_verified_at IS NULL RETURNING id`, [id, at]); }
  async setPassword(id: string, hash: string, at: Date) { await this.q(`UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1 RETURNING id`, [id, hash, at]); }
  async markSecurityChanged(id: string, at: Date) { await this.q(`UPDATE users SET security_changed_at = $2 WHERE id = $1 RETURNING id`, [id, at]); }
  async setAntiPhishingCode(id: string, code: string | null) { await this.q(`UPDATE users SET anti_phishing_code = $2 WHERE id = $1 RETURNING id`, [id, code]); }

  async createSession(s: Parameters<IdentityRepo['createSession']>[0]) {
    return (await this.one(
      `INSERT INTO sessions (user_id, token_hash, level, created_at, last_seen_at, idle_expires_at, expires_at, ip, user_agent)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7::inet, $8) RETURNING ${SESSION_COLS}`,
      [s.userId, s.tokenHash, s.level, s.now, s.idleExpiresAt, s.expiresAt, s.ip, s.userAgent], toSession))!;
  }
  findSessionByTokenHash(h: string) { return this.one(`SELECT ${SESSION_COLS} FROM sessions WHERE token_hash = $1`, [h], toSession); }
  async touchSession(id: string, last: Date, idle: Date) { await this.q(`UPDATE sessions SET last_seen_at = $2, idle_expires_at = LEAST($3, expires_at) WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [id, last, idle]); }
  async markReauth(id: string, at: Date) { await this.q(`UPDATE sessions SET reauth_at = $2 WHERE id = $1 RETURNING id`, [id, at]); }
  async revokeSession(id: string, at: Date) { await this.q(`UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [id, at]); }
  async revokeAllSessions(userId: string, at: Date, keepId?: string) {
    const rows = await this.q(`UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid) RETURNING id`, [userId, at, keepId ?? null]);
    return rows.length;
  }
  async listActiveSessions(userId: string, now: Date) {
    return (await this.q(`SELECT ${SESSION_COLS} FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2 AND idle_expires_at > $2 ORDER BY last_seen_at DESC`, [userId, now])).map(toSession);
  }

  async createToken(t: Parameters<IdentityRepo['createToken']>[0]) {
    return (await this.one(`INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at, data) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING ${TOKEN_COLS}`,
      [t.userId, t.purpose, t.tokenHash, t.expiresAt, JSON.stringify(t.data)], toToken))!;
  }
  consumeToken(h: string, purpose: TokenPurpose, now: Date) {
    return this.one(`UPDATE one_time_tokens SET used_at = $3 WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3 RETURNING ${TOKEN_COLS}`, [h, purpose, now], toToken);
  }
  peekToken(h: string, purpose: TokenPurpose, now: Date) {
    return this.one(`SELECT ${TOKEN_COLS} FROM one_time_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3`, [h, purpose, now], toToken);
  }
  async addTokenAttempt(h: string) {
    const rows = await this.q(`UPDATE one_time_tokens SET attempts = attempts + 1 WHERE token_hash = $1 AND used_at IS NULL RETURNING attempts`, [h]);
    return rows[0] ? n(rows[0].attempts) : null;
  }
  async voidTokens(userId: string, purpose: TokenPurpose, now: Date) {
    await this.q(`UPDATE one_time_tokens SET used_at = $3 WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL RETURNING id`, [userId, purpose, now]);
  }

  findExternalIdentity(provider: 'google', subject: string) {
    return this.one(`SELECT id, user_id, provider, subject, email, created_at FROM external_identities WHERE provider = $1 AND subject = $2`, [provider, subject], toIdentity);
  }
  findExternalIdentityOfUser(userId: string, provider: 'google') {
    return this.one(`SELECT id, user_id, provider, subject, email, created_at FROM external_identities WHERE user_id = $1 AND provider = $2`, [userId, provider], toIdentity);
  }
  addExternalIdentity(x: Pick<ExternalIdentity, 'userId' | 'provider' | 'subject' | 'email'>) {
    return this.one(`INSERT INTO external_identities (user_id, provider, subject, email) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING
       RETURNING id, user_id, provider, subject, email, created_at`, [x.userId, x.provider, x.subject, x.email], toIdentity);
  }
  async setExternalName(provider: 'google', subject: string, name: string | null) {
    await this.q(`UPDATE external_identities SET display_name = $3 WHERE provider = $1 AND subject = $2 RETURNING id`, [provider, subject, name]);
  }
  async externalName(userId: string, provider: 'google') {
    const r = await this.q(`SELECT display_name FROM external_identities WHERE user_id = $1 AND provider = $2`, [userId, provider]);
    return r[0]?.display_name ? String(r[0].display_name) : null;
  }
  async removeExternalIdentity(userId: string, provider: 'google') {
    return (await this.q(`DELETE FROM external_identities WHERE user_id = $1 AND provider = $2 RETURNING id`, [userId, provider])).length > 0;
  }
  getTotp(id: string) {
    return this.one(`SELECT user_id, secret_sealed, last_used_step, enabled_at FROM totp_factors WHERE user_id = $1`, [id],
      (r) => ({ userId: String(r.user_id), secretSealed: String(r.secret_sealed), lastUsedStep: n(r.last_used_step), enabledAt: dn(r.enabled_at) }));
  }
  async upsertTotp(id: string, sealed: string) {
    await this.q(`INSERT INTO totp_factors (user_id, secret_sealed) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, last_used_step = 0, enabled_at = NULL RETURNING user_id`, [id, sealed]);
  }
  async enableTotp(id: string, at: Date, step: number) { await this.q(`UPDATE totp_factors SET enabled_at = $2, last_used_step = GREATEST(last_used_step, $3) WHERE user_id = $1 RETURNING user_id`, [id, at, step]); }
  async useTotpStep(id: string, step: number) { return (await this.q(`UPDATE totp_factors SET last_used_step = $2 WHERE user_id = $1 AND last_used_step < $2 RETURNING user_id`, [id, step])).length === 1; }
  async deleteTotp(id: string) { await this.q(`DELETE FROM totp_factors WHERE user_id = $1 RETURNING user_id`, [id]); }

  async replaceRecoveryCodes(id: string, hashes: string[]) {
    await this.q(`WITH del AS (DELETE FROM recovery_codes WHERE user_id = $1 RETURNING 1)
      INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::text[]) RETURNING user_id`, [id, hashes]);
  }
  async useRecoveryCode(id: string, hash: string, at: Date) {
    return (await this.q(`UPDATE recovery_codes SET used_at = $3 WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING user_id`, [id, hash, at])).length === 1;
  }
  async countRecoveryCodes(id: string) { return n((await this.q(`SELECT count(*) AS c FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL`, [id]))[0]!.c); }

  addPasskey(p: Parameters<IdentityRepo['addPasskey']>[0]) {
    return this.one(`INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, name, backed_up) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (credential_id) DO NOTHING RETURNING ${PASSKEY_COLS}`, [p.userId, p.credentialId, p.publicKey, p.signCount, p.name, p.backedUp], toPasskey);
  }
  async listPasskeys(userId: string) { return (await this.q(`SELECT ${PASSKEY_COLS} FROM passkeys WHERE user_id = $1 ORDER BY created_at`, [userId])).map(toPasskey); }
  findPasskey(credId: string) { return this.one(`SELECT ${PASSKEY_COLS} FROM passkeys WHERE credential_id = $1`, [credId], toPasskey); }
  async deletePasskey(userId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    return (await this.q(`DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId])).length === 1;
  }
  async advancePasskeyCounter(id: string, newCount: number, at: Date) {
    return (await this.q(`UPDATE passkeys SET sign_count = $2, last_used_at = $3 WHERE id = $1 AND ($2 = 0 OR $2 > sign_count) RETURNING id`, [id, newCount, at])).length === 1;
  }

  async isKnownDevice(u: string, dh: string) { return (await this.q(`SELECT 1 AS k FROM known_devices WHERE user_id = $1 AND device_hash = $2`, [u, dh])).length === 1; }
  async addKnownDevice(u: string, dh: string) { await this.q(`INSERT INTO known_devices (user_id, device_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING user_id`, [u, dh]); }
  async logLoginEvent(e: Parameters<IdentityRepo['logLoginEvent']>[0]) {
    await this.q(`INSERT INTO login_events (user_id, email_hash, result, ip, user_agent, at) VALUES ($1, $2, $3, $4::inet, $5, $6) RETURNING id`,
      [e.userId, e.emailHash, e.result, e.ip, e.userAgent, e.at]);
  }
  async listLoginEvents(userId: string, limit: number) {
    const rows = await this.q(`SELECT result, host(ip) AS ip, user_agent, at FROM login_events WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT $2`, [userId, Math.min(limit, 100)]);
    return rows.map((r) => ({ result: r.result as LoginResult, ip: (r.ip as string) ?? null, userAgent: (r.user_agent as string) ?? null, at: d(r.at) }));
  }
  async enqueueEmail(key: string, payload: Record<string, unknown>) {
    return (await this.q(`INSERT INTO outbox (kind, dedupe_key, payload) VALUES ('email', $1, $2::jsonb) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key, JSON.stringify(payload)])).length === 1;
  }
}

function toIdentity(r: Record<string, unknown>): ExternalIdentity {
  return { id: String(r.id), userId: String(r.user_id), provider: 'google', subject: String(r.subject), email: String(r.email), createdAt: new Date(String(r.created_at)) };
}

/**
 * What the staff panel may do to a customer's sign-in (owner, 2026-12-15). Called ONLY for an executed request an
 * admin approved (the staff service and the database check that), never from the customer site.
 * Every method is safe to run twice: a second run removes or ends nothing more and sends no second email (a repeated
 * 2-step reset only starts the withdrawal pause again, which is the safe side).
 *  - lock: no sign-in at all (password, Google and passkey sign-in and every session check need status 'active');
 *    every session ends now.
 *  - unlock: a locked customer can sign in again. A closed account is never reopened here.
 *  - signOut: every session ends now; the customer signs in again.
 *  - resetTwoStep (lost phone): removes the authenticator app, recovery codes and passkeys, voids open 2-step
 *    challenges, ends every session and starts the 24-hour withdrawal pause like any other security change.
 *    The customer gets the security email, so the real owner hears about it if someone talked support into it.
 *
 * The staff app reaches customer sign-in data only through CustomerSecurityStore: a status, yes/no answers and
 * counts. Nothing it runs selects a password hash, a 2-step secret, a recovery code, a passkey key, a session token
 * or the anti-phishing code (the security email is built inside the database from the customer's own row). The full
 * identity repository stays out of the staff app (packages/reports/test/staff-privacy.test.ts).
 */
import type { Query, User } from './repo.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CustomerSignInState { status: User['status']; twoStep: boolean; sessions: number }

/** Counts only: an enabled authenticator app, passkeys, sessions still signed in at `now`. */
export interface SignInCounts { status: User['status']; authenticator: boolean; passkeys: number; sessions: number }

export interface CustomerSecurityStore {
  signInState(userId: string, now: Date): Promise<SignInCounts | null>;
  /** Moves the status only from `from` (atomic). */
  setStatus(userId: string, from: User['status'], to: User['status']): Promise<boolean>;
  revokeAllSessions(userId: string, at: Date): Promise<number>;
  /** Removes the authenticator app, recovery codes and passkeys and voids open 2-step challenges, in one step. */
  removeTwoStep(userId: string, at: Date): Promise<{ authenticator: boolean; passkeys: number }>;
  markSecurityChanged(userId: string, at: Date): Promise<void>;
  /** The security email to the customer's own address, once per key. */
  queueSecurityEmail(userId: string, key: string, what: string): Promise<boolean>;
}

/** PostgreSQL. Each statement names the columns it reads; none is a secret. */
export class PgCustomerSecurityStore implements CustomerSecurityStore {
  constructor(private readonly q: Query) {}

  async signInState(userId: string, now: Date): Promise<SignInCounts | null> {
    if (!UUID.test(userId)) return null;
    const r = (await this.q(
      `SELECT u.status,
         EXISTS (SELECT 1 FROM totp_factors t WHERE t.user_id = u.id AND t.enabled_at IS NOT NULL) AS authenticator,
         (SELECT count(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys,
         (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > $2 AND s.idle_expires_at > $2) AS sessions
       FROM users u WHERE u.id = $1`, [userId, now]))[0];
    return r ? { status: r.status as User['status'], authenticator: r.authenticator === true || r.authenticator === 't', passkeys: Number(r.passkeys), sessions: Number(r.sessions) } : null;
  }

  async setStatus(userId: string, from: User['status'], to: User['status']) {
    if (!UUID.test(userId)) return false;
    return (await this.q(`UPDATE users SET status = $3 WHERE id = $1 AND status = $2 RETURNING id`, [userId, from, to])).length === 1;
  }

  async revokeAllSessions(userId: string, at: Date) {
    if (!UUID.test(userId)) return 0;
    return (await this.q(`UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`, [userId, at])).length;
  }

  async removeTwoStep(userId: string, at: Date) {
    if (!UUID.test(userId)) return { authenticator: false, passkeys: 0 };
    // One statement, so a half-done reset cannot happen. Every part runs even though only two are counted.
    const r = (await this.q(
      `WITH t AS (DELETE FROM totp_factors WHERE user_id = $1 RETURNING user_id),
            c AS (DELETE FROM recovery_codes WHERE user_id = $1 RETURNING user_id),
            p AS (DELETE FROM passkeys WHERE user_id = $1 RETURNING id),
            v AS (UPDATE one_time_tokens SET used_at = $2 WHERE user_id = $1 AND purpose IN ('mfa_challenge', 'passkey_challenge') AND used_at IS NULL RETURNING id)
       SELECT (SELECT count(*) FROM t) AS totp, (SELECT count(*) FROM p) AS passkeys, (SELECT count(*) FROM c) AS codes, (SELECT count(*) FROM v) AS voided`,
      [userId, at]))[0]!;
    return { authenticator: Number(r.totp) > 0, passkeys: Number(r.passkeys) };
  }

  async markSecurityChanged(userId: string, at: Date) {
    if (!UUID.test(userId)) return;
    await this.q(`UPDATE users SET security_changed_at = $2 WHERE id = $1 RETURNING id`, [userId, at]);
  }

  async queueSecurityEmail(userId: string, key: string, what: string) {
    if (!UUID.test(userId)) return false;
    // Same message shape as every other security email (IdentityRepo.enqueueEmail).
    return (await this.q(
      `INSERT INTO outbox (kind, dedupe_key, payload)
       SELECT 'email', $2, jsonb_build_object('to', u.email, 'template', 'security_change', 'locale', u.locale, 'antiPhishingCode', u.anti_phishing_code, 'vars', jsonb_build_object('what', $3::text))
       FROM users u WHERE u.id = $1
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [userId, key, what])).length === 1;
  }
}

export class CustomerSecurity {
  private readonly now: () => Date;
  constructor(private readonly store: CustomerSecurityStore, now?: () => Date) { this.now = now ?? (() => new Date()); }

  private counts(userId: string) { return UUID.test(userId) ? this.store.signInState(userId, this.now()) : Promise.resolve(null); }

  /** What staff see before they ask. null = no such customer. */
  async state(userId: string): Promise<CustomerSignInState | null> {
    const s = await this.counts(userId);
    return s ? { status: s.status, twoStep: s.authenticator || s.passkeys > 0, sessions: s.sessions } : null;
  }

  async lock(userId: string): Promise<{ result: 'locked' | 'already' | 'closed' | 'not_found'; sessionsEnded: number }> {
    if (!(await this.counts(userId))) return { result: 'not_found', sessionsEnded: 0 };
    const changed = await this.store.setStatus(userId, 'active', 'locked');
    // On every run, also a repeat: nothing may stay signed in on a locked account.
    const sessionsEnded = await this.store.revokeAllSessions(userId, this.now());
    if (changed) return { result: 'locked', sessionsEnded };
    return { result: (await this.counts(userId))?.status === 'locked' ? 'already' : 'closed', sessionsEnded };
  }

  async unlock(userId: string): Promise<{ result: 'active' | 'already' | 'closed' | 'not_found' }> {
    if (!(await this.counts(userId))) return { result: 'not_found' };
    if (await this.store.setStatus(userId, 'locked', 'active')) return { result: 'active' };
    return { result: (await this.counts(userId))?.status === 'active' ? 'already' : 'closed' };
  }

  async signOut(userId: string): Promise<{ result: 'done' | 'not_found'; sessionsEnded: number }> {
    if (!(await this.counts(userId))) return { result: 'not_found', sessionsEnded: 0 };
    return { result: 'done', sessionsEnded: await this.store.revokeAllSessions(userId, this.now()) };
  }

  /** `requestId` makes the security email go out once, however often this runs. */
  async resetTwoStep(userId: string, requestId: string): Promise<{ result: 'done' | 'not_found'; authenticator: boolean; passkeys: number; sessionsEnded: number }> {
    if (!(await this.counts(userId))) return { result: 'not_found', authenticator: false, passkeys: 0, sessionsEnded: 0 };
    const at = this.now();
    // Order matters if a step fails half way (the request is then run again): pause withdrawals first, remove the
    // factors, and end the sessions last, so a session made in between ends too.
    await this.store.markSecurityChanged(userId, at);
    const removed = await this.store.removeTwoStep(userId, at);
    const sessionsEnded = await this.store.revokeAllSessions(userId, at);
    await this.store.queueSecurityEmail(userId, `security_change:${userId}:staff:${requestId}`, 'Two-step sign-in was turned off by our support team');
    return { result: 'done', authenticator: removed.authenticator, passkeys: removed.passkeys, sessionsEnded };
  }
}

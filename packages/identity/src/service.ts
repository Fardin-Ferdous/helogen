/**
 * Identity service: every sign-in flow in one place, independent of Next.js.
 *
 * Security rules applied here (see docs/specs/phase-2-identity.md and the threat model):
 *  - Generic answers: sign-up, login and reset never reveal whether an email exists.
 *  - Equal work: an unknown email still runs a full password hash (no timing oracle).
 *  - Rate limits per IP and per account; MFA codes limited per challenge.
 *  - No session exists until every required factor is passed (no "half logged in" state to abuse).
 *  - Session tokens: 256-bit random, stored only as SHA-256, new token at every login (no fixation),
 *    idle and absolute expiry, all sessions revoked on password reset or security change.
 *  - TOTP steps, recovery codes, reset links and challenges are single use, enforced atomically in storage.
 *  - Any security change starts a 24-hour withdrawal lock and sends an email.
 */
import { z } from 'zod';
import { randomToken, sha256, type FieldCipher } from './crypto.ts';
import { hashPassword, verifyPassword, checkPassword, PASSWORD_MESSAGES, noBreachCheck, DEFAULT_SCRYPT, type BreachChecker, type ScryptParams } from './password.ts';
import { newTotpSecret, verifyTotp, otpauthUri, newRecoveryCodes, hashRecoveryCode, stepAt } from './totp.ts';
import { verifyRegistration, verifyAssertion, type RelyingParty } from './webauthn.ts';
import { LIMITS, type RateLimiter } from './ratelimit.ts';
import type { IdentityRepo, Session, User } from './repo.ts';
import type { GoogleProfile } from './google.ts';

/** A name from Google for display: letters, marks, spaces, ' . - only; at most 80 characters; anything else -> null. */
export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFKC').replace(/[^\p{L}\p{M}' .-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return /\p{L}/u.test(s) ? s : null;
}

export interface IdentityConfig {
  repo: IdentityRepo;
  limiter: RateLimiter;
  cipher: FieldCipher;
  rp: RelyingParty;
  appOrigin: string;
  breach?: BreachChecker;
  scrypt?: ScryptParams;
  now?: () => Date;
  sessionIdleMs?: number;
  sessionAbsoluteMs?: number;
  reauthMaxAgeMs?: number;
  /** Name shown in authenticator apps for new 2-step set-ups (the brand; editable in the Admin CMS). */
  issuer?: () => string;
}

export interface RequestContext { ip: string | null; userAgent: string | null; deviceId: string | null }

const MIN = 60_000;
const HOUR = 60 * MIN;

/* ---------------- input schemas (CLAUDE.md rule 6) ---------------- */
const email = z.string().trim().max(254).transform((s) => s.normalize('NFKC').toLowerCase()).pipe(z.string().email());
const password = z.string().max(256);
export const SignUpInput = z.object({
  email,
  password,
  country: z.string().regex(/^[A-Z]{2}$/),
  locale: z.enum(['en', 'bn']).default('en'),
  partnerCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,16}$/).optional().or(z.literal('').transform(() => undefined)),
  termsAccepted: z.literal(true),
});
export const LoginInput = z.object({ email, password });
const code6 = z.string().trim().regex(/^\d{3}\s?\d{3}$/);
const recovery = z.string().trim().regex(/^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/);
const b64u = z.string().regex(/^[A-Za-z0-9_-]+$/).max(8192);
export const PasskeyAssertionInput = z.object({ credentialId: b64u, clientDataJSON: b64u, authenticatorData: b64u, signature: b64u });
export const PasskeyAttestationInput = z.object({ clientDataJSON: b64u, attestationObject: b64u, name: z.string().trim().min(1).max(60) });

/* ---------------- results ---------------- */
export type FieldErrors = Partial<Record<'email' | 'password' | 'country' | 'partnerCode' | 'termsAccepted' | 'code' | 'form', string>>;
export interface IssuedSession { token: string; session: Session; maxAgeSeconds: number }

export type LoginOutcome =
  | { status: 'ok'; session: IssuedSession; user: User; mfaEnrolled: boolean; newDevice: boolean }
  | { status: 'mfa_required'; challengeToken: string; methods: ('totp' | 'passkey' | 'recovery')[]; maxAgeSeconds: number }
  | { status: 'invalid'; message: string }
  | { status: 'rate_limited'; message: string; retryAfterSeconds: number };
/** Google sign-in can also mean "new here" (finish opening the account) or "this email already has an account". */
export type GoogleOutcome = LoginOutcome
  | { status: 'google_signup'; ticket: string; email: string; maxAgeSeconds: number }
  | { status: 'google_link_needed'; message: string };
export const GOOGLE_MESSAGES = {
  linkNeeded: 'This email has an account. Sign in with your password, then connect Google in Security.',
  failed: 'Google sign-in did not work. Please try again.',
  taken: 'This Google account is already connected to another account.',
  already: 'Your account is already connected to a Google account. Remove it first.',
  notYours: 'Use the Google account that is connected to your account.',
  reauth: 'For your safety, confirm it is you first.',
  useCode: 'Your account uses an authenticator app: confirm with its code instead.',
} as const;

export const MESSAGES = {
  badLogin: 'Email or password is wrong.',
  limited: 'Too many tries. Wait a few minutes and try again.',
  badCode: 'That code did not work. Try again.',
  challengeGone: 'This sign-in expired. Please start again.',
  tooManyCodes: 'Too many wrong codes. Please sign in again.',
  signUpDone: 'Check your email to confirm your account.',
  resetSent: 'If that email has an account, we sent a reset link.',
  linkInvalid: 'This link is invalid or has expired. Ask for a new one.',
} as const;

export class IdentityService {
  private readonly repo: IdentityRepo;
  private readonly now: () => Date;
  private readonly idleMs: number;
  private readonly absoluteMs: number;
  private readonly reauthMs: number;
  private readonly scrypt: ScryptParams;
  private dummyHash?: Promise<string>;

  constructor(private readonly cfg: IdentityConfig) {
    this.repo = cfg.repo;
    this.now = cfg.now ?? (() => new Date());
    this.idleMs = cfg.sessionIdleMs ?? 30 * MIN;
    this.absoluteMs = cfg.sessionAbsoluteMs ?? 12 * HOUR;
    this.reauthMs = cfg.reauthMaxAgeMs ?? 5 * MIN;
    this.scrypt = cfg.scrypt ?? DEFAULT_SCRYPT;
  }

  private later(ms: number) { return new Date(this.now().getTime() + ms); }
  private dummy() { return (this.dummyHash ??= hashPassword(randomToken(), this.scrypt)); }
  private deviceHash(ctx: RequestContext) { return ctx.deviceId ? sha256(`dev:${ctx.deviceId}`) : null; }

  private async email(user: Pick<User, 'id' | 'email' | 'antiPhishingCode' | 'locale'>, template: string, vars: Record<string, string> = {}, dedupe = randomToken(16)) {
    await this.repo.enqueueEmail(`${template}:${user.id}:${dedupe}`, { to: user.email, template, locale: user.locale, antiPhishingCode: user.antiPhishingCode, vars });
  }

  private async issueSession(user: User, ctx: RequestContext): Promise<IssuedSession> {
    const token = randomToken(32);
    const session = await this.repo.createSession({
      userId: user.id, tokenHash: sha256(token), level: 'full', now: this.now(),
      idleExpiresAt: this.later(this.idleMs), expiresAt: this.later(this.absoluteMs),
      ip: ctx.ip, userAgent: ctx.userAgent?.slice(0, 512) ?? null,
    });
    return { token, session, maxAgeSeconds: Math.floor(this.absoluteMs / 1000) };
  }

  private async afterFullLogin(user: User, ctx: RequestContext): Promise<boolean> {
    const dh = this.deviceHash(ctx);
    let newDevice = false;
    if (dh && !(await this.repo.isKnownDevice(user.id, dh))) {
      newDevice = (await this.repo.listLoginEvents(user.id, 1)).length > 0; // first ever login is not "new"
      await this.repo.addKnownDevice(user.id, dh);
      if (newDevice) await this.email(user, 'new_device', { ip: ctx.ip ?? 'unknown', device: ctx.userAgent?.slice(0, 120) ?? 'unknown' });
    }
    await this.repo.logLoginEvent({ userId: user.id, emailHash: null, result: 'success', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
    return newDevice;
  }

  private async factors(userId: string) {
    const [totp, keys] = await Promise.all([this.repo.getTotp(userId), this.repo.listPasskeys(userId)]);
    return { totp: !!totp?.enabledAt, passkey: keys.length > 0 };
  }

  /* ================= Sign up ================= */
  async signUp(raw: unknown, ctx: RequestContext): Promise<{ ok: true; message: string } | { ok: false; errors: FieldErrors }> {
    const parsed = SignUpInput.safeParse(raw);
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const i of parsed.error.issues) {
        const f = i.path[0] as keyof FieldErrors;
        errors[f] ??= f === 'email' ? 'Enter a valid email.' : f === 'termsAccepted' ? 'Please accept the terms to continue.' : f === 'country' ? 'Choose your country.' : f === 'partnerCode' ? 'Partner codes are 4–16 letters or numbers.' : 'Check this field.';
      }
      return { ok: false, errors };
    }
    const input = parsed.data;
    if (!(await this.cfg.limiter.hit(LIMITS.signupPerIp, ctx.ip ?? 'none')).allowed) return { ok: false, errors: { form: MESSAGES.limited } };
    const problems = await checkPassword(input.password, { email: input.email, breach: this.cfg.breach ?? noBreachCheck });
    if (problems.length) return { ok: false, errors: { password: PASSWORD_MESSAGES[problems[0]!] } };

    const hash = await hashPassword(input.password, this.scrypt);
    const user = await this.repo.createUser({ email: input.email, country: input.country, locale: input.locale, passwordHash: hash, partnerCode: input.partnerCode ?? null, termsAcceptedAt: this.now() });
    if (!user) {
      // Same answer as success; the real owner gets a heads-up instead (no account enumeration).
      const existing = await this.repo.findUserByEmail(input.email);
      if (existing) await this.email(existing, 'signup_attempt_existing', {}, `${stepAt(this.now().getTime())}`);
      return { ok: true, message: MESSAGES.signUpDone };
    }
    await this.sendVerification(user);
    return { ok: true, message: MESSAGES.signUpDone };
  }

  private async sendVerification(user: User) {
    const token = randomToken(32);
    await this.repo.voidTokens(user.id, 'verify_email', this.now());
    await this.repo.createToken({ userId: user.id, purpose: 'verify_email', tokenHash: sha256(token), expiresAt: this.later(24 * HOUR), data: {} });
    await this.email(user, 'verify_email', { link: `${this.cfg.appOrigin}/verify-email?token=${token}` });
  }

  /** Called from a POST (the email link opens a page with a Confirm button, so link scanners cannot use it up). */
  async verifyEmail(token: string): Promise<{ ok: boolean; message: string }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { ok: false, message: MESSAGES.linkInvalid };
    const t = await this.repo.consumeToken(sha256(token), 'verify_email', this.now());
    if (!t?.userId) return { ok: false, message: MESSAGES.linkInvalid };
    await this.repo.markEmailVerified(t.userId, this.now());
    return { ok: true, message: 'Email confirmed. You can sign in now.' };
  }

  /* ================= Log in ================= */
  async login(raw: unknown, ctx: RequestContext): Promise<LoginOutcome> {
    const parsed = LoginInput.safeParse(raw);
    if (!parsed.success) { await this.dummy().then((h) => verifyPassword('x', h, this.scrypt)); return { status: 'invalid', message: MESSAGES.badLogin }; }
    const { email: em, password: pw } = parsed.data;
    const emailKey = sha256(`acct:${em}`);

    const ipHit = await this.cfg.limiter.hit(LIMITS.loginPerIp, ctx.ip ?? 'none');
    const acctBlocked = await this.cfg.limiter.isBlocked(LIMITS.loginPerAccount, emailKey);
    if (!ipHit.allowed || acctBlocked) {
      const user = await this.repo.findUserByEmail(em);
      await this.repo.logLoginEvent({ userId: user?.id ?? null, emailHash: user ? null : emailKey, result: 'rate_limited', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
      return { status: 'rate_limited', message: MESSAGES.limited, retryAfterSeconds: Math.ceil((ipHit.retryAfterMs || LIMITS.loginPerAccount.windowMs) / 1000) };
    }

    const user = await this.repo.findUserByEmail(em);
    const check = await verifyPassword(pw, user?.passwordHash ?? (await this.dummy()), this.scrypt);
    if (!user || !check.ok || user.status !== 'active') {
      await this.cfg.limiter.hit(LIMITS.loginPerAccount, emailKey);
      await this.repo.logLoginEvent({ userId: user?.id ?? null, emailHash: user ? null : emailKey, result: user && check.ok ? 'locked' : 'bad_password', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
      return { status: 'invalid', message: MESSAGES.badLogin };
    }
    await this.cfg.limiter.clear(LIMITS.loginPerAccount, emailKey);
    if (check.needsRehash) await this.repo.setPassword(user.id, await hashPassword(pw, this.scrypt), user.passwordChangedAt);

    return this.afterFirstStep(user, ctx);
  }

  /** After the password (or Google) is right: ask for the second step if the customer has one, else sign in. */
  private async afterFirstStep(user: User, ctx: RequestContext): Promise<LoginOutcome> {
    const f = await this.factors(user.id);
    if (f.totp || f.passkey) {
      const challengeToken = randomToken(32);
      await this.repo.createToken({ userId: user.id, purpose: 'mfa_challenge', tokenHash: sha256(challengeToken), expiresAt: this.later(5 * MIN), data: { ip: ctx.ip } });
      const methods: ('totp' | 'passkey' | 'recovery')[] = [];
      if (f.passkey) methods.push('passkey');
      if (f.totp) methods.push('totp');
      methods.push('recovery');
      return { status: 'mfa_required', challengeToken, methods, maxAgeSeconds: 300 };
    }
    const session = await this.issueSession(user, ctx);
    const newDevice = await this.afterFullLogin(user, ctx);
    return { status: 'ok', session, user, mfaEnrolled: false, newDevice };
  }

  /** Second step with an authenticator code or a recovery code. */
  async completeMfa(challengeToken: string, method: 'totp' | 'recovery', code: string, ctx: RequestContext): Promise<LoginOutcome> {
    const tokenHash = sha256(String(challengeToken));
    const challenge = await this.repo.peekToken(tokenHash, 'mfa_challenge', this.now());
    if (!challenge?.userId) return { status: 'invalid', message: MESSAGES.challengeGone };
    const attempts = await this.repo.addTokenAttempt(tokenHash);
    if (attempts === null) return { status: 'invalid', message: MESSAGES.challengeGone };
    if (attempts > LIMITS.mfaPerChallenge.max) {
      await this.repo.voidTokens(challenge.userId, 'mfa_challenge', this.now());
      await this.repo.logLoginEvent({ userId: challenge.userId, emailHash: null, result: 'mfa_failed', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
      return { status: 'invalid', message: MESSAGES.tooManyCodes };
    }
    const user = await this.repo.findUserById(challenge.userId);
    if (!user || user.status !== 'active') return { status: 'invalid', message: MESSAGES.challengeGone };

    let passed = false;
    if (method === 'totp' && code6.safeParse(code).success) {
      const factor = await this.repo.getTotp(user.id);
      if (factor?.enabledAt) {
        const secret = this.cfg.cipher.decrypt(factor.secretSealed, `totp:${user.id}`);
        const step = verifyTotp(secret, code, { nowMs: this.now().getTime(), lastUsedStep: factor.lastUsedStep });
        passed = step !== null && (await this.repo.useTotpStep(user.id, step));
      }
    } else if (method === 'recovery' && recovery.safeParse(code).success) {
      passed = await this.repo.useRecoveryCode(user.id, hashRecoveryCode(code), this.now());
      if (passed) await this.email(user, 'recovery_code_used', { left: String(await this.repo.countRecoveryCodes(user.id)) });
    }
    if (!passed) {
      await this.repo.logLoginEvent({ userId: user.id, emailHash: null, result: 'mfa_failed', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
      return { status: 'invalid', message: MESSAGES.badCode };
    }
    // Use up the challenge atomically: if two requests race, only one gets a session.
    if (!(await this.repo.consumeToken(tokenHash, 'mfa_challenge', this.now()))) return { status: 'invalid', message: MESSAGES.challengeGone };
    const session = await this.issueSession(user, ctx);
    const newDevice = await this.afterFullLogin(user, ctx);
    return { status: 'ok', session, user, mfaEnrolled: true, newDevice };
  }

  /* ================= Sign in with Google ================= */
  /** Google said who this is (signature and claims already checked by GoogleSignIn). */
  async googleLogin(p: GoogleProfile, ctx: RequestContext): Promise<GoogleOutcome> {
    const ipHit = await this.cfg.limiter.hit(LIMITS.loginPerIp, ctx.ip ?? 'none');
    if (!ipHit.allowed) return { status: 'rate_limited', message: MESSAGES.limited, retryAfterSeconds: Math.ceil(ipHit.retryAfterMs / 1000) };
    const link = await this.repo.findExternalIdentity('google', p.subject);
    if (link) {
      const user = await this.repo.findUserById(link.userId);
      if (!user || user.status !== 'active') {
        await this.repo.logLoginEvent({ userId: user?.id ?? null, emailHash: null, result: 'locked', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
        return { status: 'invalid', message: GOOGLE_MESSAGES.failed };
      }
      if (!user.emailVerifiedAt && link.email === user.email) await this.repo.markEmailVerified(user.id, this.now());
      await this.repo.setExternalName('google', p.subject, cleanDisplayName(p.name));
      // A second step (authenticator or passkey) is still asked for: Google does not skip it.
      return this.afterFirstStep(user, ctx);
    }
    // Never join a Google account to an existing customer just because the email matches: the customer must sign
    // in the usual way and connect Google themselves (stops account take-over through a look-alike email setup).
    if (await this.repo.findUserByEmail(p.email)) return { status: 'google_link_needed', message: GOOGLE_MESSAGES.linkNeeded };
    const ticket = randomToken(32);
    await this.repo.createToken({ userId: null, purpose: 'google_signup', tokenHash: sha256(ticket), expiresAt: this.later(15 * MIN), data: { subject: p.subject, email: p.email, name: cleanDisplayName(p.name) } });
    return { status: 'google_signup', ticket, email: p.email, maxAgeSeconds: 15 * 60 };
  }

  /** The email shown on "finish opening your account" (null when the ticket is gone). */
  async googleSignupEmail(ticket: unknown): Promise<string | null> {
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
    const t = await this.repo.peekToken(sha256(ticket), 'google_signup', this.now());
    return typeof t?.data.email === 'string' ? t.data.email : null;
  }

  /** Opens the account for a new Google customer: country, terms (and an optional partner code) are still needed. */
  async finishGoogleSignUp(ticket: unknown, raw: unknown, ctx: RequestContext):
    Promise<{ ok: true; session: IssuedSession; user: User } | { ok: false; errors: FieldErrors }> {
    const parsed = SignUpInput.omit({ email: true, password: true }).safeParse(raw);
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const i of parsed.error.issues) {
        const f = i.path[0] as keyof FieldErrors;
        errors[f] ??= f === 'termsAccepted' ? 'Please accept the terms to continue.' : f === 'country' ? 'Choose your country.' : f === 'partnerCode' ? 'Partner codes are 4–16 letters or numbers.' : 'Check this field.';
      }
      return { ok: false, errors };
    }
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) return { ok: false, errors: { form: MESSAGES.challengeGone } };
    if (!(await this.cfg.limiter.hit(LIMITS.signupPerIp, ctx.ip ?? 'none')).allowed) return { ok: false, errors: { form: MESSAGES.limited } };
    const t = await this.repo.consumeToken(sha256(ticket), 'google_signup', this.now()); // usable once, even when racing
    const subject = typeof t?.data.subject === 'string' ? t.data.subject : null;
    const em = typeof t?.data.email === 'string' ? t.data.email : null;
    if (!subject || !em) return { ok: false, errors: { form: MESSAGES.challengeGone } };
    if (await this.repo.findExternalIdentity('google', subject)) return { ok: false, errors: { form: GOOGLE_MESSAGES.taken } };
    const input = parsed.data;
    // No password: an unguessable one is stored. The customer can set a real one with "Forgot password".
    const user = await this.repo.createUser({ email: em, country: input.country, locale: input.locale, passwordHash: await hashPassword(randomToken(32), this.scrypt), partnerCode: input.partnerCode ?? null, termsAcceptedAt: this.now() });
    if (!user) return { ok: false, errors: { form: GOOGLE_MESSAGES.linkNeeded } };
    await this.repo.markEmailVerified(user.id, this.now()); // Google checked this email
    if (!(await this.repo.addExternalIdentity({ userId: user.id, provider: 'google', subject, email: em }))) return { ok: false, errors: { form: GOOGLE_MESSAGES.taken } };
    await this.repo.setExternalName('google', subject, cleanDisplayName(t?.data.name));
    const fresh = (await this.repo.findUserById(user.id))!;
    const session = await this.issueSession(fresh, ctx);
    await this.afterFullLogin(fresh, ctx);
    return { ok: true, session, user: fresh };
  }

  /** Connect Google to a signed-in customer. Needs a recent "confirm it's you" (15 minutes: the trip to Google). */
  async linkGoogle(sess: { user: User; session: Session }, p: GoogleProfile): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!sess.session.reauthAt || this.now().getTime() - sess.session.reauthAt.getTime() > 15 * MIN) return { ok: false, message: GOOGLE_MESSAGES.reauth };
    if (await this.repo.findExternalIdentityOfUser(sess.user.id, 'google')) return { ok: false, message: GOOGLE_MESSAGES.already };
    const other = await this.repo.findExternalIdentity('google', p.subject);
    if (other) return { ok: false, message: other.userId === sess.user.id ? GOOGLE_MESSAGES.already : GOOGLE_MESSAGES.taken };
    if (!(await this.repo.addExternalIdentity({ userId: sess.user.id, provider: 'google', subject: p.subject, email: p.email }))) return { ok: false, message: GOOGLE_MESSAGES.taken };
    await this.repo.setExternalName('google', p.subject, cleanDisplayName(p.name));
    await this.securityChanged(sess.user, sess.session.id, 'Google sign-in connected');
    return { ok: true };
  }

  async unlinkGoogle(sess: { user: User; session: Session }): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.hasRecentReauth(sess.session)) return { ok: false, message: GOOGLE_MESSAGES.reauth };
    if (!(await this.repo.removeExternalIdentity(sess.user.id, 'google'))) return { ok: false, message: GOOGLE_MESSAGES.failed };
    await this.securityChanged(sess.user, sess.session.id, 'Google sign-in removed');
    return { ok: true };
  }

  /** "Confirm it's you" with Google — only for customers without an authenticator app (they use its code). */
  async reauthWithGoogle(sess: { user: User; session: Session }, p: GoogleProfile): Promise<{ ok: true } | { ok: false; message: string }> {
    if ((await this.factors(sess.user.id)).totp) return { ok: false, message: GOOGLE_MESSAGES.useCode };
    const link = await this.repo.findExternalIdentityOfUser(sess.user.id, 'google');
    if (!link || link.subject !== p.subject) return { ok: false, message: GOOGLE_MESSAGES.notYours };
    await this.repo.markReauth(sess.session.id, this.now());
    return { ok: true };
  }

  /** The name Google gave for this customer (display only; null when none). */
  async googleName(userId: string): Promise<string | null> {
    return cleanDisplayName(await this.repo.externalName(userId, 'google'));
  }

  async googleConnected(userId: string): Promise<{ email: string; since: Date } | null> {
    const x = await this.repo.findExternalIdentityOfUser(userId, 'google');
    return x ? { email: x.email, since: x.createdAt } : null;
  }

  /* ================= Passkey sign-in (no password needed) ================= */
  async beginPasskeyLogin(ctx: RequestContext): Promise<{ ok: true; challenge: string; rpId: string; timeoutMs: number } | { ok: false }> {
    if (!(await this.cfg.limiter.hit(LIMITS.passkeyOptionsPerIp, ctx.ip ?? 'none')).allowed) return { ok: false };
    const challenge = randomToken(32);
    await this.repo.createToken({ userId: null, purpose: 'passkey_challenge', tokenHash: sha256(challenge), expiresAt: this.later(5 * MIN), data: { kind: 'login' } });
    return { ok: true, challenge, rpId: this.cfg.rp.id, timeoutMs: 5 * MIN };
  }

  async finishPasskeyLogin(challenge: string, raw: unknown, ctx: RequestContext): Promise<LoginOutcome> {
    const parsed = PasskeyAssertionInput.safeParse(raw);
    if (!parsed.success) return { status: 'invalid', message: MESSAGES.challengeGone };
    if (!(await this.cfg.limiter.hit(LIMITS.loginPerIp, ctx.ip ?? 'none')).allowed) return { status: 'rate_limited', message: MESSAGES.limited, retryAfterSeconds: 900 };
    const t = await this.repo.consumeToken(sha256(String(challenge)), 'passkey_challenge', this.now());
    if (!t || t.data.kind !== 'login') return { status: 'invalid', message: MESSAGES.challengeGone };
    const key = await this.repo.findPasskey(parsed.data.credentialId);
    const user = key ? await this.repo.findUserById(key.userId) : null;
    if (!key || !user || user.status !== 'active') return { status: 'invalid', message: 'This passkey is not linked to an account.' };
    try {
      const r = verifyAssertion({
        clientDataJSON: Buffer.from(parsed.data.clientDataJSON, 'base64url'),
        authenticatorData: Buffer.from(parsed.data.authenticatorData, 'base64url'),
        signature: Buffer.from(parsed.data.signature, 'base64url'),
        expectedChallenge: challenge, rp: this.cfg.rp, publicKeyCose: key.publicKey, storedSignCount: key.signCount,
      });
      if (!(await this.repo.advancePasskeyCounter(key.id, r.newSignCount, this.now()))) throw new Error('counter');
    } catch {
      await this.repo.logLoginEvent({ userId: user.id, emailHash: null, result: 'mfa_failed', ip: ctx.ip, userAgent: ctx.userAgent, at: this.now() });
      return { status: 'invalid', message: 'That passkey did not work. Try again.' };
    }
    const session = await this.issueSession(user, ctx);
    const newDevice = await this.afterFullLogin(user, ctx);
    return { status: 'ok', session, user, mfaEnrolled: true, newDevice };
  }

  /* ================= Sessions ================= */
  async getSession(token: string | undefined | null): Promise<{ user: User; session: Session } | null> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const s = await this.repo.findSessionByTokenHash(sha256(token));
    const now = this.now();
    if (!s || s.revokedAt || s.level !== 'full' || s.expiresAt <= now || s.idleExpiresAt <= now) return null;
    const user = await this.repo.findUserById(s.userId);
    if (!user || user.status !== 'active') return null;
    if (now.getTime() - s.lastSeenAt.getTime() > MIN) {
      const idle = new Date(Math.min(now.getTime() + this.idleMs, s.expiresAt.getTime()));
      await this.repo.touchSession(s.id, now, idle);
      s.lastSeenAt = now; s.idleExpiresAt = idle;
    }
    return { user, session: s };
  }

  async logout(token: string | undefined | null) {
    if (!token) return;
    const s = await this.repo.findSessionByTokenHash(sha256(token));
    if (s) await this.repo.revokeSession(s.id, this.now());
  }

  async logoutOthers(userId: string, keepSessionId: string) { return this.repo.revokeAllSessions(userId, this.now(), keepSessionId); }

  /** Step-up: needed before withdrawals and security changes (CLAUDE.md rule 8). */
  async reauthenticate(sess: { user: User; session: Session }, input: { password?: string; code?: string }): Promise<boolean> {
    const f = await this.factors(sess.user.id);
    let ok = false;
    if (f.totp && input.code && code6.safeParse(input.code).success) {
      const factor = (await this.repo.getTotp(sess.user.id))!;
      const step = verifyTotp(this.cfg.cipher.decrypt(factor.secretSealed, `totp:${sess.user.id}`), input.code, { nowMs: this.now().getTime(), lastUsedStep: factor.lastUsedStep });
      ok = step !== null && (await this.repo.useTotpStep(sess.user.id, step));
    } else if (!f.totp && input.password) {
      ok = (await verifyPassword(input.password, sess.user.passwordHash, this.scrypt)).ok;
    }
    if (ok) await this.repo.markReauth(sess.session.id, this.now());
    return ok;
  }

  hasRecentReauth(session: Session): boolean {
    return !!session.reauthAt && this.now().getTime() - session.reauthAt.getTime() <= this.reauthMs;
  }

  /** Withdrawals stay locked for 24 hours after any security change. */
  withdrawalLockedUntil(user: User): Date | null {
    // Opening the account is not a security change (both times are set together at sign-up).
    if (user.securityChangedAt.getTime() - user.createdAt.getTime() < 1000) return null;
    const until = new Date(user.securityChangedAt.getTime() + 24 * HOUR);
    return until > this.now() ? until : null;
  }

  private async securityChanged(user: User, keepSessionId: string | null, what: string) {
    await this.repo.markSecurityChanged(user.id, this.now());
    if (keepSessionId) await this.repo.revokeAllSessions(user.id, this.now(), keepSessionId);
    await this.email(user, 'security_change', { what });
  }

  /* ================= Authenticator app ================= */
  async beginTotpEnrolment(sess: { user: User; session: Session }) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    const secret = newTotpSecret();
    await this.repo.upsertTotp(sess.user.id, this.cfg.cipher.encrypt(secret, `totp:${sess.user.id}`));
    return { ok: true as const, secret, uri: otpauthUri(secret, sess.user.email, this.cfg.issuer?.() ?? 'Helogen') };
  }

  async confirmTotpEnrolment(sess: { user: User; session: Session }, code: string) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    const factor = await this.repo.getTotp(sess.user.id);
    if (!factor || factor.enabledAt || !code6.safeParse(code).success) return { ok: false as const, reason: 'code' as const };
    const step = verifyTotp(this.cfg.cipher.decrypt(factor.secretSealed, `totp:${sess.user.id}`), code, { nowMs: this.now().getTime() });
    if (step === null) return { ok: false as const, reason: 'code' as const };
    await this.repo.enableTotp(sess.user.id, this.now(), step);
    const { codes, hashes } = newRecoveryCodes();
    await this.repo.replaceRecoveryCodes(sess.user.id, hashes);
    await this.securityChanged(sess.user, sess.session.id, 'Authenticator app turned on');
    return { ok: true as const, recoveryCodes: codes };
  }

  /* ================= Passkey registration ================= */
  async beginPasskeyRegistration(sess: { user: User; session: Session }) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    const challenge = randomToken(32);
    await this.repo.createToken({ userId: sess.user.id, purpose: 'passkey_challenge', tokenHash: sha256(challenge), expiresAt: this.later(5 * MIN), data: { kind: 'register' } });
    const existing = (await this.repo.listPasskeys(sess.user.id)).map((p) => p.credentialId);
    return { ok: true as const, challenge, rp: { id: this.cfg.rp.id, name: this.cfg.rp.name }, user: { id: Buffer.from(sess.user.id).toString('base64url'), name: sess.user.email }, excludeCredentials: existing };
  }

  async finishPasskeyRegistration(sess: { user: User; session: Session }, challenge: string, raw: unknown) {
    const parsed = PasskeyAttestationInput.safeParse(raw);
    if (!parsed.success) return { ok: false as const, message: 'Could not read the passkey. Try again.' };
    const t = await this.repo.consumeToken(sha256(String(challenge)), 'passkey_challenge', this.now());
    if (!t || t.userId !== sess.user.id || t.data.kind !== 'register') return { ok: false as const, message: MESSAGES.challengeGone };
    let reg;
    try {
      reg = verifyRegistration({ clientDataJSON: Buffer.from(parsed.data.clientDataJSON, 'base64url'), attestationObject: Buffer.from(parsed.data.attestationObject, 'base64url'), expectedChallenge: challenge, rp: this.cfg.rp });
    } catch {
      return { ok: false as const, message: 'This passkey could not be checked. Try again.' };
    }
    const added = await this.repo.addPasskey({ userId: sess.user.id, credentialId: reg.credentialId, publicKey: reg.publicKeyCose, signCount: reg.signCount, name: parsed.data.name, backedUp: reg.backedUp });
    if (!added) return { ok: false as const, message: 'This passkey is already registered.' };
    await this.securityChanged(sess.user, sess.session.id, 'Passkey added');
    return { ok: true as const };
  }

  /* ================= Password reset ================= */
  async requestPasswordReset(rawEmail: unknown, ctx: RequestContext): Promise<{ message: string }> {
    const parsed = email.safeParse(rawEmail);
    const ipOk = (await this.cfg.limiter.hit(LIMITS.resetPerIp, ctx.ip ?? 'none')).allowed;
    if (!parsed.success || !ipOk) return { message: MESSAGES.resetSent };
    if (!(await this.cfg.limiter.hit(LIMITS.resetPerAccount, sha256(`acct:${parsed.data}`))).allowed) return { message: MESSAGES.resetSent };
    const user = await this.repo.findUserByEmail(parsed.data);
    if (user && user.status === 'active') {
      const token = randomToken(32);
      await this.repo.voidTokens(user.id, 'reset_password', this.now());
      await this.repo.createToken({ userId: user.id, purpose: 'reset_password', tokenHash: sha256(token), expiresAt: this.later(30 * MIN), data: {} });
      await this.email(user, 'reset_password', { link: `${this.cfg.appOrigin}/reset-password?token=${token}`, ip: ctx.ip ?? 'unknown' });
    }
    return { message: MESSAGES.resetSent };
  }

  async resetPassword(token: string, newPassword: string): Promise<{ ok: true; message: string } | { ok: false; errors: FieldErrors }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(token))) return { ok: false, errors: { form: MESSAGES.linkInvalid } };
    const tokenHash = sha256(token);
    const peek = await this.repo.peekToken(tokenHash, 'reset_password', this.now());
    if (!peek?.userId) return { ok: false, errors: { form: MESSAGES.linkInvalid } };
    const user = await this.repo.findUserById(peek.userId);
    if (!user) return { ok: false, errors: { form: MESSAGES.linkInvalid } };
    const problems = await checkPassword(String(newPassword), { email: user.email, breach: this.cfg.breach ?? noBreachCheck });
    if (problems.length) return { ok: false, errors: { password: PASSWORD_MESSAGES[problems[0]!] } };
    if (!(await this.repo.consumeToken(tokenHash, 'reset_password', this.now()))) return { ok: false, errors: { form: MESSAGES.linkInvalid } };
    await this.repo.setPassword(user.id, await hashPassword(newPassword, this.scrypt), this.now());
    await this.repo.revokeAllSessions(user.id, this.now());
    await this.repo.markSecurityChanged(user.id, this.now());
    await this.email(user, 'security_change', { what: 'Password changed' });
    return { ok: true, message: 'Password changed. Please sign in.' };
  }

  /* ================= Change password (signed in) ================= */
  async changePassword(sess: { user: User; session: Session }, current: unknown, next: unknown): Promise<{ ok: true } | { ok: false; errors: FieldErrors }> {
    const cur = String(current ?? '').slice(0, 256);
    const nxt = String(next ?? '').slice(0, 256);
    if (!(await this.cfg.limiter.hit(LIMITS.loginPerAccount, sha256(`acct:${sess.user.email}`))).allowed) return { ok: false, errors: { form: MESSAGES.limited } };
    if (!(await verifyPassword(cur, sess.user.passwordHash, this.scrypt)).ok) return { ok: false, errors: { password: MESSAGES.badLogin } };
    const problems = await checkPassword(nxt, { email: sess.user.email, breach: this.cfg.breach ?? noBreachCheck });
    if (problems.length) return { ok: false, errors: { form: PASSWORD_MESSAGES[problems[0]!] } };
    await this.repo.setPassword(sess.user.id, await hashPassword(nxt, this.scrypt), this.now());
    await this.securityChanged(sess.user, sess.session.id, 'Password changed');
    return { ok: true };
  }

  /* ================= Remove passkey / new recovery codes ================= */
  async removePasskey(sess: { user: User; session: Session }, passkeyId: unknown) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    if (!(await this.repo.deletePasskey(sess.user.id, String(passkeyId ?? '')))) return { ok: false as const, reason: 'missing' as const };
    await this.securityChanged(sess.user, sess.session.id, 'Passkey removed');
    return { ok: true as const };
  }

  async regenerateRecoveryCodes(sess: { user: User; session: Session }) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    if (!(await this.factors(sess.user.id)).totp) return { ok: false as const, reason: 'no_totp' as const };
    const { codes, hashes } = newRecoveryCodes();
    await this.repo.replaceRecoveryCodes(sess.user.id, hashes);
    await this.email(sess.user, 'security_change', { what: 'New recovery codes made' });
    return { ok: true as const, codes };
  }

  /* ================= Anti-phishing code ================= */
  async setAntiPhishingCode(sess: { user: User; session: Session }, raw: unknown) {
    if (!this.hasRecentReauth(sess.session)) return { ok: false as const, reason: 'reauth' as const };
    const code = String(raw ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(code)) return { ok: false as const, reason: 'format' as const };
    await this.repo.setAntiPhishingCode(sess.user.id, code);
    await this.email({ ...sess.user, antiPhishingCode: code }, 'security_change', { what: 'Anti-phishing code changed' });
    return { ok: true as const };
  }

  async securityOverview(user: User, currentSessionId: string) {
    const [f, sessions, events, codesLeft, keys] = await Promise.all([
      this.factors(user.id), this.repo.listActiveSessions(user.id, this.now()), this.repo.listLoginEvents(user.id, 20),
      this.repo.countRecoveryCodes(user.id), this.repo.listPasskeys(user.id),
    ]);
    return {
      totp: f.totp, passkeys: keys.map((k) => ({ id: k.id, name: k.name, lastUsedAt: k.lastUsedAt, backedUp: k.backedUp })),
      recoveryCodesLeft: codesLeft, withdrawalLockedUntil: this.withdrawalLockedUntil(user),
      sessions: sessions.map((s) => ({ id: s.id, current: s.id === currentSessionId, ip: s.ip, userAgent: s.userAgent, lastSeenAt: s.lastSeenAt })),
      events,
    };
  }
}

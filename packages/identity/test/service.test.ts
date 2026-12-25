/**
 * Identity flows end to end (MemoryRepo + MemoryStore, controllable clock),
 * including the Phase 2 attack tests: credential stuffing, account probing,
 * session theft and expiry, two-step bypass, code replay, link reuse and races.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { IdentityService, MESSAGES, type RequestContext } from '../src/service.ts';
import { MemoryRepo } from '../src/repo.ts';
import { CustomerSecurity } from '../src/customer-security.ts';
import { MemoryStore, RateLimiter, LIMITS } from '../src/ratelimit.ts';
import { FieldCipher, randomToken } from '../src/crypto.ts';
import { totp } from '../src/totp.ts';
import type { ScryptParams } from '../src/password.ts';
import { authenticator, RP } from './fake-authenticator.ts';

const FAST: ScryptParams = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };
const MIN = 60_000;
const PW = 'calm river trading desk';

let clock: number;
let repo: MemoryRepo;
let svc: IdentityService;
const ctx = (over: Partial<RequestContext> = {}): RequestContext => ({ ip: '203.0.113.10', userAgent: 'Firefox test', deviceId: 'device-A', ...over });
const tick = (ms: number) => { clock += ms; };
const outbox = (template: string) => [...repo.outbox.values()].filter((p) => p.template === template);
const linkToken = (template: string) => new URL(String((outbox(template).at(-1)!.vars as Record<string, string>).link)).searchParams.get('token')!;

beforeEach(() => {
  clock = Date.parse('2026-12-07T09:00:00Z');
  repo = new MemoryRepo();
  const now = () => clock;
  svc = new IdentityService({
    repo, limiter: new RateLimiter(new MemoryStore(now), now),
    cipher: new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1'),
    rp: RP, appOrigin: RP.origin, scrypt: FAST, now: () => new Date(clock),
  });
});

async function signUpAndVerify(email = 'rafi@example.com') {
  const r = await svc.signUp({ email, password: PW, country: 'BD', termsAccepted: true }, ctx());
  assert.equal(r.ok, true);
  assert.equal((await svc.verifyEmail(linkToken('verify_email'))).ok, true);
  tick(60_000); // the account is a minute old before any security change (sign-up itself is not one)
  return (await repo.findUserByEmail(email))!;
}
async function loginFull(email = 'rafi@example.com', c = ctx()) {
  const r = await svc.login({ email, password: PW }, c);
  assert.equal(r.status, 'ok');
  return r.status === 'ok' ? r : (null as never);
}
async function enableTotp() {
  const { session } = await loginFull();
  const sess = (await svc.getSession(session.token))!;
  assert.equal((await svc.beginTotpEnrolment(sess)).ok, false, 'needs a fresh password check first');
  assert.equal(await svc.reauthenticate(sess, { password: PW }), true);
  const fresh = (await svc.getSession(session.token))!;
  const begun = await svc.beginTotpEnrolment(fresh);
  assert.ok(begun.ok);
  const done = await svc.confirmTotpEnrolment(fresh, totp(begun.secret, clock));
  assert.ok(done.ok);
  return { secret: begun.secret, codes: done.recoveryCodes, token: session.token };
}

/* ---------------- sign up ---------------- */
test('sign up: validation, plain-word errors, NIST password rules', async () => {
  const bad = await svc.signUp({ email: 'nope', password: 'short', country: 'bd', termsAccepted: false }, ctx());
  assert.equal(bad.ok, false);
  if (!bad.ok) { assert.ok(bad.errors.email); assert.ok(bad.errors.country); assert.ok(bad.errors.termsAccepted); }
  const weak = await svc.signUp({ email: 'a@example.com', password: 'password123', country: 'BD', termsAccepted: true }, ctx());
  assert.equal(weak.ok, false);
  const noSymbolsNeeded = await svc.signUp({ email: 'b@example.com', password: 'blue lamp quiet morning', country: 'BD', termsAccepted: true }, ctx());
  assert.equal(noSymbolsNeeded.ok, true, 'a long passphrase without symbols is fine');
  const odd = await svc.signUp({ email: 'c@example.com', password: PW, country: 'BD', termsAccepted: true, extra: '<script>' }, ctx());
  assert.equal(odd.ok, true, 'unknown fields are ignored');
});

test('sign up does not reveal existing accounts', async () => {
  await signUpAndVerify();
  const again = await svc.signUp({ email: 'RAFI@Example.com', password: 'another long passphrase', country: 'BD', termsAccepted: true }, ctx());
  assert.deepEqual(again, { ok: true, message: MESSAGES.signUpDone }, 'same answer as a new sign-up');
  assert.equal(outbox('signup_attempt_existing').length, 1, 'the real owner is told instead');
  assert.equal(repo.users.size, 1);
});

test('email link is single use and must look right', async () => {
  await svc.signUp({ email: 'm@example.com', password: PW, country: 'BD', termsAccepted: true }, ctx());
  const t = linkToken('verify_email');
  assert.equal((await svc.verifyEmail(t)).ok, true);
  assert.equal((await svc.verifyEmail(t)).ok, false);
  assert.equal((await svc.verifyEmail("' OR 1=1 --")).ok, false);
  assert.equal((await svc.verifyEmail(randomToken())).ok, false);
});

/* ---------------- log in ---------------- */
test('a new account is not paused for withdrawals (only real security changes pause them)', async () => {
  const u = await signUpAndVerify();
  assert.equal(svc.withdrawalLockedUntil(u), null);
});

test('login without two-step gives a session; wrong details give one generic message', async () => {
  await signUpAndVerify();
  const ok = await loginFull();
  assert.match(ok.session.token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(repo.sessions.get(ok.session.session.id)!.tokenHash, ok.session.token, 'only the hash is stored');
  const wrongPw = await svc.login({ email: 'rafi@example.com', password: 'wrong wrong wrong' }, ctx());
  const noUser = await svc.login({ email: 'ghost@example.com', password: 'wrong wrong wrong' }, ctx());
  assert.deepEqual(wrongPw, noUser, 'same answer whether or not the account exists');
  assert.deepEqual(wrongPw, { status: 'invalid', message: MESSAGES.badLogin });
});

test('attack: credential stuffing on one account is stopped after 5 tries', async () => {
  await signUpAndVerify();
  for (let i = 0; i < LIMITS.loginPerAccount.max; i++) {
    await svc.login({ email: 'rafi@example.com', password: `guess number ${i}` }, ctx({ ip: `198.51.100.${i}` }));
  }
  const right = await svc.login({ email: 'rafi@example.com', password: PW }, ctx({ ip: '192.0.2.99' }));
  assert.equal(right.status, 'rate_limited', 'even the right password waits, from any IP');
  tick(31 * MIN);
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'ok', 'opens again later');
});

test('attack: one IP spraying many accounts is stopped', async () => {
  let last;
  for (let i = 0; i <= LIMITS.loginPerIp.max; i++) last = await svc.login({ email: `victim${i}@example.com`, password: 'spray spray spray' }, ctx({ ip: '198.51.100.66' }));
  assert.equal(last!.status, 'rate_limited');
});

test('hostile login input never crashes and never logs in', async () => {
  await signUpAndVerify();
  for (const raw of [null, 'x', { email: ['rafi@example.com'], password: PW }, { email: 'rafi@example.com', password: { $ne: '' } }, { email: 'a'.repeat(5000) + '@x.com', password: PW }, { email: 'rafi@example.com', password: 'x'.repeat(10_000) }]) {
    assert.equal((await svc.login(raw, ctx())).status, 'invalid');
  }
});

/* ---------------- sessions ---------------- */
test('attack: stolen or guessed cookies do not work; sessions expire', async () => {
  await signUpAndVerify();
  const { session } = await loginFull();
  assert.ok(await svc.getSession(session.token));
  assert.equal(await svc.getSession(randomToken()), null, 'guessed token');
  assert.equal(await svc.getSession(session.session.tokenHash), null, 'leaked database hash is not a cookie');
  assert.equal(await svc.getSession(session.token + 'x'), null);
  tick(29 * MIN); assert.ok(await svc.getSession(session.token), 'activity keeps it alive');
  tick(31 * MIN); assert.equal(await svc.getSession(session.token), null, 'idle 30 minutes → signed out');

  const s2 = (await loginFull()).session;
  for (let i = 0; i < 26; i++) { tick(29 * MIN); await svc.getSession(s2.token); }
  assert.equal(await svc.getSession(s2.token), null, 'absolute 12-hour limit even when active');
});

test('every login makes a new token; logout and "sign out others" revoke', async () => {
  await signUpAndVerify();
  const a = (await loginFull()).session;
  const b = (await loginFull('rafi@example.com', ctx({ deviceId: 'device-B' }))).session;
  assert.notEqual(a.token, b.token);
  const sessB = (await svc.getSession(b.token))!;
  assert.equal(await svc.logoutOthers(sessB.user.id, sessB.session.id), 1);
  assert.equal(await svc.getSession(a.token), null);
  await svc.logout(b.token);
  assert.equal(await svc.getSession(b.token), null);
});

test('new device sends an alert email (with the anti-phishing code)', async () => {
  const u = await signUpAndVerify();
  await repo.setAntiPhishingCode(u.id, 'BLUEFOX');
  await loginFull();
  assert.equal(outbox('new_device').length, 0, 'first ever login is not an alert');
  await loginFull('rafi@example.com', ctx({ deviceId: 'device-B' }));
  const mail = outbox('new_device');
  assert.equal(mail.length, 1);
  assert.equal(mail[0]!.antiPhishingCode, 'BLUEFOX');
});

/* ---------------- two-step ---------------- */
test('authenticator app: enrol, then login needs the code; no session before it', async () => {
  const u = await signUpAndVerify();
  const { secret, codes } = await enableTotp();
  assert.equal(codes.length, 10);
  assert.ok(svc.withdrawalLockedUntil((await repo.findUserById(u.id))!), 'security change locks withdrawals 24h');
  assert.equal(outbox('security_change').length, 1);

  tick(MIN);
  const first = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  assert.equal(first.status, 'mfa_required');
  if (first.status !== 'mfa_required') return;
  assert.equal(await svc.getSession(first.challengeToken), null, 'attack: the challenge is not a session');
  const sessionsBefore = repo.sessions.size;
  assert.equal((await svc.completeMfa(first.challengeToken, 'totp', '000000', ctx())).status, 'invalid');
  assert.equal(repo.sessions.size, sessionsBefore);
  const ok = await svc.completeMfa(first.challengeToken, 'totp', totp(secret, clock), ctx());
  assert.equal(ok.status, 'ok');
  assert.equal((await svc.completeMfa(first.challengeToken, 'totp', totp(secret, clock), ctx())).status, 'invalid', 'challenge used up');

  const second = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  if (second.status !== 'mfa_required') return assert.fail();
  assert.equal((await svc.completeMfa(second.challengeToken, 'totp', totp(secret, clock), ctx())).status, 'invalid', 'attack: same code cannot be replayed');
  tick(30_000);
  assert.equal((await svc.completeMfa(second.challengeToken, 'totp', totp(secret, clock), ctx())).status, 'ok');
});

test('attack: brute forcing the 6-digit code locks the challenge after 5 tries', async () => {
  await signUpAndVerify();
  const { secret } = await enableTotp();
  tick(MIN);
  const r = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  if (r.status !== 'mfa_required') return assert.fail();
  for (let i = 0; i < 5; i++) await svc.completeMfa(r.challengeToken, 'totp', String(100000 + i), ctx());
  const late = await svc.completeMfa(r.challengeToken, 'totp', totp(secret, clock), ctx());
  assert.equal(late.status, 'invalid', 'even the right code is refused now');
});

test('recovery codes: single use, and a race of two codes yields one session', async () => {
  await signUpAndVerify();
  const { codes } = await enableTotp();
  tick(MIN);
  const r = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  if (r.status !== 'mfa_required') return assert.fail();
  const before = repo.sessions.size;
  const results = await Promise.all([svc.completeMfa(r.challengeToken, 'recovery', codes[0]!, ctx()), svc.completeMfa(r.challengeToken, 'recovery', codes[1]!, ctx())]);
  assert.equal(results.filter((x) => x.status === 'ok').length, 1);
  assert.equal(repo.sessions.size, before + 1);
  const r2 = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  if (r2.status !== 'mfa_required') return assert.fail();
  const used = results[0]!.status === 'ok' ? codes[0]! : codes[1]!;
  assert.equal((await svc.completeMfa(r2.challengeToken, 'recovery', used, ctx())).status, 'invalid');
  assert.equal((await svc.completeMfa(r2.challengeToken, 'recovery', codes[2]!.toLowerCase(), ctx())).status, 'ok', 'case does not matter');
  assert.ok(outbox('recovery_code_used').length >= 2);
});

test('after two-step is on, step-up needs the code, not just the password', async () => {
  await signUpAndVerify();
  const { secret, token } = await enableTotp();
  tick(10 * MIN);
  const sess = (await svc.getSession(token))!;
  assert.equal(svc.hasRecentReauth(sess.session), false, 'step-up expires after 5 minutes');
  assert.equal(await svc.reauthenticate(sess, { password: PW }), false);
  assert.equal(await svc.reauthenticate(sess, { code: totp(secret, clock) }), true);
});

/* ---------------- passkeys ---------------- */
test('passkey: register, sign in without password, replay and cloning refused', async () => {
  await signUpAndVerify();
  const { session } = await loginFull();
  const sess = (await svc.getSession(session.token))!;
  await svc.reauthenticate(sess, { password: PW });
  const fresh = (await svc.getSession(session.token))!;
  const begin = await svc.beginPasskeyRegistration(fresh);
  if (!begin.ok) return assert.fail();
  const device = authenticator();
  const att = device.create(begin.challenge);
  const reg = await svc.finishPasskeyRegistration(fresh, begin.challenge, { clientDataJSON: att.clientDataJSON.toString('base64url'), attestationObject: att.attestationObject.toString('base64url'), name: 'My phone' });
  assert.deepEqual(reg, { ok: true });

  const enc = (x: ReturnType<typeof device.get>) => ({ credentialId: device.credId.toString('base64url'), clientDataJSON: x.clientDataJSON.toString('base64url'), authenticatorData: x.authenticatorData.toString('base64url'), signature: x.signature.toString('base64url') });
  const c1 = await svc.beginPasskeyLogin(ctx()); if (!c1.ok) return assert.fail();
  const a1 = enc(device.get(c1.challenge));
  assert.equal((await svc.finishPasskeyLogin(c1.challenge, a1, ctx())).status, 'ok');
  assert.equal((await svc.finishPasskeyLogin(c1.challenge, a1, ctx())).status, 'invalid', 'attack: replay of a used challenge');

  const c2 = await svc.beginPasskeyLogin(ctx()); if (!c2.ok) return assert.fail();
  const stale = enc(device.get(c2.challenge, { counterStep: 0 }));
  assert.equal((await svc.finishPasskeyLogin(c2.challenge, stale, ctx())).status, 'invalid', 'attack: cloned key (counter did not move)');

  const thief = authenticator();
  const c3 = await svc.beginPasskeyLogin(ctx()); if (!c3.ok) return assert.fail();
  const forged = { ...enc(thief.get(c3.challenge)), credentialId: device.credId.toString('base64url') };
  assert.equal((await svc.finishPasskeyLogin(c3.challenge, forged, ctx())).status, 'invalid', 'attack: another key cannot sign for this passkey');

  const pw = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  assert.equal(pw.status, 'mfa_required', 'with a passkey, password alone is no longer enough');

  const key = (await repo.listPasskeys(fresh.user.id))[0]!;
  tick(10 * MIN);
  const later = (await svc.getSession(session.token))!;
  assert.deepEqual(await svc.removePasskey(later, key.id), { ok: false, reason: 'reauth' });
  await svc.reauthenticate(later, { password: PW });
  const again = (await svc.getSession(session.token))!;
  assert.deepEqual(await svc.removePasskey(again, randomToken()), { ok: false, reason: 'missing' });
  assert.deepEqual(await svc.removePasskey(again, key.id), { ok: true });
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'ok');
});

test('attack: passkey challenge requests are limited per IP (no database flooding)', async () => {
  let last;
  for (let i = 0; i <= LIMITS.passkeyOptionsPerIp.max; i++) last = await svc.beginPasskeyLogin(ctx({ ip: '198.51.100.77' }));
  assert.deepEqual(last, { ok: false });
  assert.equal((await svc.beginPasskeyLogin(ctx({ ip: '198.51.100.78' }))).ok, true);
});

test('change password: needs the current one, signs out other devices, locks withdrawals', async () => {
  await signUpAndVerify();
  const other = (await loginFull('rafi@example.com', ctx({ deviceId: 'device-B' }))).session;
  const { session } = await loginFull();
  const sess = (await svc.getSession(session.token))!;
  assert.equal((await svc.changePassword(sess, 'not my password', 'fresh new passphrase here')).ok, false);
  const weak = await svc.changePassword(sess, PW, '12345678');
  assert.equal(weak.ok, false);
  assert.deepEqual(await svc.changePassword(sess, PW, 'fresh new passphrase here'), { ok: true });
  assert.ok(await svc.getSession(session.token), 'this device stays signed in');
  assert.equal(await svc.getSession(other.token), null, 'other devices are signed out');
  assert.ok(svc.withdrawalLockedUntil((await repo.findUserById(sess.user.id))!));
  assert.equal((await svc.login({ email: 'rafi@example.com', password: 'fresh new passphrase here' }, ctx())).status, 'ok');
});

test('new recovery codes replace the old set', async () => {
  await signUpAndVerify();
  const { codes, token } = await enableTotp();
  const sess = (await svc.getSession(token))!;
  const r = await svc.regenerateRecoveryCodes(sess);
  if (!r.ok) return assert.fail();
  assert.equal(r.codes.length, 10);
  tick(MIN);
  const login = await svc.login({ email: 'rafi@example.com', password: PW }, ctx());
  if (login.status !== 'mfa_required') return assert.fail();
  assert.equal((await svc.completeMfa(login.challengeToken, 'recovery', codes[0]!, ctx())).status, 'invalid', 'old codes no longer work');
  assert.equal((await svc.completeMfa(login.challengeToken, 'recovery', r.codes[0]!, ctx())).status, 'ok');
});

/* ---------------- password reset ---------------- */
test('password reset: same answer for any email, single-use link, signs out everywhere', async () => {
  await signUpAndVerify();
  const old = (await loginFull()).session;
  assert.deepEqual(await svc.requestPasswordReset('ghost@example.com', ctx()), { message: MESSAGES.resetSent });
  assert.equal(outbox('reset_password').length, 0);
  assert.deepEqual(await svc.requestPasswordReset('rafi@example.com', ctx()), { message: MESSAGES.resetSent });
  const t = linkToken('reset_password');

  const weak = await svc.resetPassword(t, 'password');
  assert.equal(weak.ok, false);
  const done = await svc.resetPassword(t, 'new quiet harbour lights');
  assert.equal(done.ok, true, 'a weak first try does not burn the link');
  assert.equal((await svc.resetPassword(t, 'another fresh passphrase')).ok, false, 'link is single use');
  assert.equal(await svc.getSession(old.token), null, 'old sessions are gone');
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'invalid');
  assert.equal((await svc.login({ email: 'rafi@example.com', password: 'new quiet harbour lights' }, ctx())).status, 'ok');
  assert.ok(svc.withdrawalLockedUntil((await repo.findUserByEmail('rafi@example.com'))!));
});

test('a newer reset link cancels the older one; links expire after 30 minutes', async () => {
  await signUpAndVerify();
  await svc.requestPasswordReset('rafi@example.com', ctx());
  const first = linkToken('reset_password');
  await svc.requestPasswordReset('rafi@example.com', ctx());
  const second = linkToken('reset_password');
  assert.equal((await svc.resetPassword(first, 'new quiet harbour lights')).ok, false);
  tick(31 * MIN);
  assert.equal((await svc.resetPassword(second, 'new quiet harbour lights')).ok, false);
});

test('reset requests are limited per account (no inbox flooding)', async () => {
  await signUpAndVerify();
  for (let i = 0; i < 6; i++) await svc.requestPasswordReset('rafi@example.com', ctx({ ip: `198.51.100.${i}` }));
  assert.equal(outbox('reset_password').length, LIMITS.resetPerAccount.max);
});

/* ---------------- staff controls (owner, 2026-12-15): run only for an executed, admin-approved request ---------------- */
test('staff lock: every session ends, sign-in refused, a repeat changes nothing; a closed account is never reopened', async () => {
  const user = await signUpAndVerify();
  const a = await loginFull();
  const b = await loginFull();
  const sec = new CustomerSecurity(repo, () => new Date(clock));
  assert.deepEqual(await sec.state(user.id), { status: 'active', twoStep: false, sessions: 2 });
  assert.deepEqual(await sec.lock(user.id), { result: 'locked', sessionsEnded: 2 });
  assert.equal(await svc.getSession(a.session.token), null);
  assert.equal(await svc.getSession(b.session.token), null);
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'invalid', 'a locked customer cannot sign in');
  assert.deepEqual(await sec.lock(user.id), { result: 'already', sessionsEnded: 0 });
  assert.equal(await sec.state('1 OR 1=1'), null, 'made-up ids find nothing');
  assert.deepEqual(await sec.lock('00000000-0000-4000-8000-000000000000'), { result: 'not_found', sessionsEnded: 0 });
  assert.deepEqual(await sec.unlock(user.id), { result: 'active' });
  assert.deepEqual(await sec.unlock(user.id), { result: 'already' });
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'ok', 'unlocked: signs in again');
  await repo.setStatus(user.id, 'active', 'closed');
  assert.deepEqual(await sec.unlock(user.id), { result: 'closed' });
  assert.equal((await sec.lock(user.id)).result, 'closed');
  assert.equal((await repo.findUserById(user.id))!.status, 'closed', 'a closed account stays closed');
});

test('staff sign-out: every session ends now; the customer can sign in again', async () => {
  const user = await signUpAndVerify();
  const a = await loginFull();
  const sec = new CustomerSecurity(repo, () => new Date(clock));
  assert.deepEqual(await sec.signOut(user.id), { result: 'done', sessionsEnded: 1 });
  assert.equal(await svc.getSession(a.session.token), null);
  assert.deepEqual(await sec.signOut(user.id), { result: 'done', sessionsEnded: 0 });
  assert.ok(await svc.getSession((await loginFull()).session.token), 'not locked: signs in again');
});

test('staff 2-step reset: authenticator, codes and passkeys go, sessions end, withdrawals pause, one email per request', async () => {
  const user = await signUpAndVerify();
  const { token } = await enableTotp();
  await repo.addPasskey({ userId: user.id, credentialId: 'A'.repeat(43), publicKey: Buffer.from([1]), signCount: 0, name: 'Phone', backedUp: false });
  const sec = new CustomerSecurity(repo, () => new Date(clock));
  assert.equal((await sec.state(user.id))!.twoStep, true);
  tick(MIN);
  const emails = outbox('security_change').length;
  assert.deepEqual(await sec.resetTwoStep(user.id, 'req-1'), { result: 'done', authenticator: true, passkeys: 1, sessionsEnded: 1 });
  assert.equal(await svc.getSession(token), null, 'the old session ended');
  assert.equal(await repo.getTotp(user.id), null);
  assert.equal(await repo.countRecoveryCodes(user.id), 0);
  assert.equal((await repo.listPasskeys(user.id)).length, 0);
  const after = (await repo.findUserById(user.id))!;
  assert.equal(after.securityChangedAt.getTime(), clock, 'the 24-hour withdrawal pause starts now');
  assert.ok(svc.withdrawalLockedUntil(after));
  assert.equal(outbox('security_change').length, emails + 1, 'the customer is told');
  assert.equal((await svc.login({ email: 'rafi@example.com', password: PW }, ctx())).status, 'ok', 'the password alone signs in now');
  assert.deepEqual(await sec.resetTwoStep(user.id, 'req-1'), { result: 'done', authenticator: false, passkeys: 0, sessionsEnded: 1 });
  assert.equal(outbox('security_change').length, emails + 1, 'running the same request again sends no second email');
  assert.equal((await sec.resetTwoStep('nope', 'req-2')).result, 'not_found');
});

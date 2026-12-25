/**
 * Sign in with Google: the OpenID Connect checks (against a fake Google that signs real RS256 tokens) and the
 * account rules (new customer, existing email, linking, second step, races). Attack tests are marked "attack:".
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign, randomBytes, createHash } from 'node:crypto';
import { GoogleSignIn, GOOGLE, googleRedirectUri, type GoogleAttempt } from '../src/google.ts';
import { IdentityService, GOOGLE_MESSAGES, cleanDisplayName, type RequestContext } from '../src/service.ts';
import { MemoryRepo } from '../src/repo.ts';
import { MemoryStore, RateLimiter } from '../src/ratelimit.ts';
import { FieldCipher } from '../src/crypto.ts';
import { totp } from '../src/totp.ts';
import { RP } from './fake-authenticator.ts';

const CLIENT = '1234567890-abcdefghijklmnop.apps.googleusercontent.com';
const REDIRECT = 'http://localhost:3000/api/auth/google/callback';
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const evil = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'key-1';
let clock = Date.parse('2026-12-07T09:00:00Z');
const nowS = () => Math.floor(clock / 1000);

function jwt(claims: Record<string, unknown>, o: { key?: typeof google.privateKey; kid?: string; alg?: string } = {}) {
  const head = Buffer.from(JSON.stringify({ alg: o.alg ?? 'RS256', kid: o.kid ?? KID, typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(o.key ?? google.privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const claims = (a: GoogleAttempt, over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com', aud: CLIENT, azp: CLIENT, sub: '109876543210987654321', email: 'Rafi@Gmail.com', email_verified: true,
  name: 'Rafi Ahmed', nonce: a.nonce, iat: nowS(), exp: nowS() + 3600, ...over,
});

/** The fake Google: token endpoint checks the PKCE verifier and hands back whatever ID token the test chose. */
let nextToken: (a: GoogleAttempt) => string;
let seen: { url: string; body?: string }[] = [];
let current: GoogleAttempt;
const fakeFetch = (async (url: string, init?: RequestInit) => {
  seen.push({ url, body: init?.body ? String(init.body) : undefined });
  if (init?.redirect !== 'error') throw new Error('redirects must be refused');
  if (url === GOOGLE.keys) return Response.json({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] });
  if (url === GOOGLE.token) {
    const f = new URLSearchParams(String(init!.body));
    const challenge = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
    if (f.get('code') !== 'good-code-123' || f.get('client_secret') !== 'secret-value-xyz' || challenge !== lastChallenge) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json({ id_token: nextToken(current), access_token: 'x', token_type: 'Bearer' });
  }
  return new Response('no', { status: 404 });
}) as unknown as typeof fetch;
let lastChallenge = '';
let g: GoogleSignIn;

function begin(intent: GoogleAttempt['intent'] = 'login') {
  const r = g.start(intent, '/accounts');
  current = r.attempt;
  const u = new URL(r.url);
  lastChallenge = u.searchParams.get('code_challenge')!;
  return { attempt: r.attempt, url: u };
}
const back = (a: GoogleAttempt, over: Record<string, string> = {}) => new URLSearchParams({ state: a.state, code: 'good-code-123', ...over });

beforeEach(() => {
  seen = [];
  nextToken = (a) => jwt(claims(a));
  g = new GoogleSignIn({ clientId: CLIENT, clientSecret: 'secret-value-xyz', redirectUri: REDIRECT, fetchImpl: fakeFetch, now: () => clock }); // secret-scan:allow fake secret for the fake Google in this test
});

test('Google: the trip out carries state, nonce and a PKCE challenge; the way back gives the verified account', async () => {
  const { attempt, url } = begin();
  assert.equal(url.origin + url.pathname, GOOGLE.auth);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.ok(!url.toString().includes(attempt.verifier), 'the verifier itself never leaves our side');
  const r = await g.finish(attempt, back(attempt));
  assert.deepEqual(r, { ok: true, profile: { subject: '109876543210987654321', email: 'rafi@gmail.com', name: 'Rafi Ahmed' } });
  assert.ok(seen.some((x) => x.url === GOOGLE.token && x.body?.includes('code_verifier=')));
});

test('attack: forged or wrong ID tokens are refused (signature, alg, issuer, audience, nonce, time, email)', async () => {
  const bad: [string, (a: GoogleAttempt) => string][] = [
    ['signed by someone else', (a) => jwt(claims(a), { key: evil.privateKey })],
    ['alg none', (a) => jwt(claims(a), { alg: 'none' })],
    ['alg HS256', (a) => jwt(claims(a), { alg: 'HS256' })],
    ['unknown key id', (a) => jwt(claims(a), { kid: 'nope' })],
    ['wrong issuer', (a) => jwt(claims(a, { iss: 'https://evil.example' }))],
    ['token for another app', (a) => jwt(claims(a, { aud: 'other.apps.googleusercontent.com' }))],
    ['other azp', (a) => jwt(claims(a, { azp: 'other.apps.googleusercontent.com' }))],
    ['replayed (other nonce)', (a) => jwt(claims(a, { nonce: 'x'.repeat(43) }))],
    ['expired', (a) => jwt(claims(a, { exp: nowS() - 120 }))],
    ['issued in the future', (a) => jwt(claims(a, { iat: nowS() + 3600 }))],
    ['odd subject', (a) => jwt(claims(a, { sub: '../../admin' }))],
    ['tampered body', (a) => { const [h, , s] = jwt(claims(a)).split('.'); return `${h}.${Buffer.from(JSON.stringify(claims(a, { sub: '1' }))).toString('base64url')}.${s}`; }],
  ];
  for (const [name, make] of bad) {
    nextToken = make;
    const { attempt } = begin();
    const r = await g.finish(attempt, back(attempt));
    assert.equal(r.ok, false, name);
  }
  nextToken = (a) => jwt(claims(a, { email_verified: false }));
  let { attempt } = begin();
  assert.deepEqual(await g.finish(attempt, back(attempt)), { ok: false, error: 'unverified_email' }, 'an unverified Google email is never trusted');
  nextToken = (a) => jwt(claims(a, { email: 'a@b.co<script>' }));
  ({ attempt } = begin());
  assert.deepEqual(await g.finish(attempt, back(attempt)), { ok: false, error: 'unverified_email' });
});

test('attack: login CSRF, a stolen code, an old try and a cancelled try change nothing', async () => {
  const { attempt } = begin();
  assert.deepEqual(await g.finish(attempt, back(attempt, { state: 'A'.repeat(43) })), { ok: false, error: 'state' }, 'someone else\'s state');
  assert.deepEqual(await g.finish(null, back(attempt)), { ok: false, error: 'state' }, 'no cookie (link opened on another browser)');
  assert.deepEqual(await g.finish({ ...attempt, verifier: randomBytes(36).toString('base64url') }, back(attempt)), { ok: false, error: 'exchange' }, 'code without the matching PKCE verifier');
  assert.deepEqual(await g.finish(attempt, back(attempt, { code: 'stolen-code-999' })), { ok: false, error: 'exchange' });
  assert.deepEqual(await g.finish(attempt, new URLSearchParams({ state: attempt.state, error: 'access_denied' })), { ok: false, error: 'denied' });
  clock += 11 * 60_000;
  try { assert.deepEqual(await g.finish(attempt, back(attempt)), { ok: false, error: 'expired' }); } finally { clock -= 11 * 60_000; }
  assert.throws(() => new GoogleSignIn({ clientId: 'abc', clientSecret: 'secret-value-xyz', redirectUri: REDIRECT }), /GOOGLE_CLIENT_ID/); // secret-scan:allow fake secret for the fake Google in this test
});

/* ---------------- account rules ---------------- */
let repo: MemoryRepo, svc: IdentityService;
const ctx = (over: Partial<RequestContext> = {}): RequestContext => ({ ip: '203.0.113.20', userAgent: 'Firefox test', deviceId: 'device-G', ...over });
const P = { subject: '109876543210987654321', email: 'rafi@gmail.com', name: 'Rafi' };
const FORM = { country: 'BD', locale: 'en', termsAccepted: true };
function freshService() {
  repo = new MemoryRepo();
  const now = () => clock;
  svc = new IdentityService({ repo, limiter: new RateLimiter(new MemoryStore(now), now), cipher: new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1'),
    rp: RP, appOrigin: RP.origin, scrypt: { N: 2 ** 12, r: 8, p: 1, keyLen: 32 }, now: () => new Date(clock) });
}

test('Google: a new customer finishes with country + terms, gets a verified email and a session; next time signs straight in', async () => {
  freshService();
  const first = await svc.googleLogin(P, ctx());
  assert.equal(first.status, 'google_signup');
  if (first.status !== 'google_signup') return;
  assert.equal(await svc.googleSignupEmail(first.ticket), 'rafi@gmail.com');
  const bad = await svc.finishGoogleSignUp(first.ticket, { ...FORM, termsAccepted: false }, ctx());
  assert.ok(!bad.ok && bad.errors.termsAccepted, 'terms still needed');
  const done = await svc.finishGoogleSignUp(first.ticket, { ...FORM, partnerCode: 'ABCD12' }, ctx());
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.ok(done.user.emailVerifiedAt, 'Google checked the email');
  assert.equal(done.user.partnerCode, 'ABCD12');
  assert.equal((await svc.finishGoogleSignUp(first.ticket, FORM, ctx())).ok, false, 'the ticket works once');
  const again = await svc.googleLogin(P, ctx());
  assert.equal(again.status, 'ok');
  assert.equal((await svc.googleLogin({ ...P, email: 'renamed@gmail.com' }, ctx())).status, 'ok', 'the link is the Google account id, not the email');
  assert.equal(await svc.googleName(done.user.id), 'Rafi', 'the Google name is kept for display');
  await svc.googleLogin({ ...P, name: 'Md Rafi Islam' }, ctx());
  assert.equal(await svc.googleName(done.user.id), 'Md Rafi Islam', 'a new name from Google replaces the old one');
});

test('Google display name: cleaned, short, never markup', () => {
  assert.equal(cleanDisplayName('  Md   Fardin  Ferdous '), 'Md Fardin Ferdous');
  assert.equal(cleanDisplayName('<script>alert(1)</script>'), 'script alert script');
  assert.equal(cleanDisplayName('ফারদিন'), 'ফারদিন');
  assert.equal(cleanDisplayName('12345'), null);
  assert.equal(cleanDisplayName(''), null);
  assert.equal(cleanDisplayName({ name: 'x' }), null);
  assert.equal(cleanDisplayName('A'.repeat(500))!.length, 80);
});

test('attack: Google with the email of an existing customer does NOT get into that account', async () => {
  freshService();
  await svc.signUp({ email: 'rafi@gmail.com', password: 'calm river trading desk', country: 'BD', termsAccepted: true }, ctx());
  const r = await svc.googleLogin(P, ctx());
  assert.deepEqual(r, { status: 'google_link_needed', message: GOOGLE_MESSAGES.linkNeeded });
  assert.equal(repo.sessions.size, 0, 'no session was made');
});

test('Google: the second step is still asked for; linking needs "confirm it is you"; one Google per customer', async () => {
  freshService();
  await svc.signUp({ email: 'mita@example.com', password: 'calm river trading desk', country: 'BD', termsAccepted: true }, ctx());
  const user = (await repo.findUserByEmail('mita@example.com'))!;
  clock += 60_000; // a minute after opening the account
  const login = await svc.login({ email: 'mita@example.com', password: 'calm river trading desk' }, ctx());
  assert.equal(login.status, 'ok');
  if (login.status !== 'ok') return;
  const sess = { user, session: login.session.session };
  const G = { subject: '200000000000000000001', email: 'mita.g@gmail.com', name: null };
  assert.deepEqual(await svc.linkGoogle(sess, G), { ok: false, message: GOOGLE_MESSAGES.reauth }, 'a stolen session cannot add its own Google');
  assert.ok(await svc.reauthenticate(sess, { password: 'calm river trading desk' }));
  const fresh = { user, session: (await repo.findSessionByTokenHash(login.session.session.tokenHash))! };
  assert.deepEqual(await svc.linkGoogle(fresh, G), { ok: true });
  assert.deepEqual(await svc.linkGoogle(fresh, { ...G, subject: '300' }), { ok: false, message: GOOGLE_MESSAGES.already });
  assert.ok(svc.withdrawalLockedUntil((await repo.findUserById(user.id))!), 'a security change: withdrawals wait 24 hours');

  // Another customer cannot take the same Google account.
  freshCustomerTakes: {
    await svc.signUp({ email: 'other@example.com', password: 'calm river trading desk', country: 'BD', termsAccepted: true }, ctx({ ip: '198.51.100.9' }));
    const o = (await repo.findUserByEmail('other@example.com'))!;
    const ol = await svc.login({ email: 'other@example.com', password: 'calm river trading desk' }, ctx({ ip: '198.51.100.9' }));
    if (ol.status !== 'ok') break freshCustomerTakes;
    await svc.reauthenticate({ user: o, session: ol.session.session }, { password: 'calm river trading desk' });
    const os = { user: o, session: (await repo.findSessionByTokenHash(ol.session.session.tokenHash))! };
    assert.deepEqual(await svc.linkGoogle(os, G), { ok: false, message: GOOGLE_MESSAGES.taken });
  }

  // Turn on the authenticator: Google sign-in now needs its code too.
  const en = await svc.beginTotpEnrolment(fresh);
  if (!en.ok) throw new Error('enrolment');
  await svc.confirmTotpEnrolment(fresh, totp(en.secret, clock));
  const viaGoogle = await svc.googleLogin(G, ctx());
  assert.equal(viaGoogle.status, 'mfa_required', 'Google does not skip the authenticator');
  assert.deepEqual(await svc.reauthWithGoogle(fresh, G), { ok: false, message: GOOGLE_MESSAGES.useCode });

  // Removing Google needs a recent confirmation and is a security change.
  clock += 10 * 60_000;
  const later = { user, session: (await repo.findSessionByTokenHash(login.session.session.tokenHash))! };
  assert.deepEqual(await svc.unlinkGoogle(later), { ok: false, message: GOOGLE_MESSAGES.reauth });
});

test('Google: "confirm it is you" with Google only works with the connected Google account', async () => {
  freshService();
  const s = await svc.googleLogin(P, ctx());
  if (s.status !== 'google_signup') throw new Error();
  const done = await svc.finishGoogleSignUp(s.ticket, FORM, ctx());
  if (!done.ok) throw new Error();
  const sess = { user: done.user, session: done.session.session };
  assert.deepEqual(await svc.reauthWithGoogle(sess, { ...P, subject: '999' }), { ok: false, message: GOOGLE_MESSAGES.notYours });
  assert.deepEqual(await svc.reauthWithGoogle(sess, P), { ok: true });
  assert.ok(svc.hasRecentReauth((await repo.findSessionByTokenHash(done.session.session.tokenHash))!));
});

test('race: the same sign-up ticket used 5 times at once opens one account', async () => {
  freshService();
  const s = await svc.googleLogin(P, ctx());
  if (s.status !== 'google_signup') throw new Error();
  const rs = await Promise.all(Array.from({ length: 5 }, () => svc.finishGoogleSignUp(s.ticket, FORM, ctx())));
  assert.equal(rs.filter((r) => r.ok).length, 1);
  assert.equal(repo.users.size, 1);
});

test('redirect URI: defaults to this site, and a configured one must be exactly this site\'s callback', () => {
  assert.equal(googleRedirectUri('http://localhost:3000', undefined, false), 'http://localhost:3000/api/auth/google/callback');
  assert.equal(googleRedirectUri('https://app.example.com/', 'https://app.example.com/api/auth/google/callback', true), 'https://app.example.com/api/auth/google/callback');
  const bad = [
    'https://evil.example/api/auth/google/callback', // another site
    'https://app.example.com.evil.example/api/auth/google/callback',
    'http://app.example.com/api/auth/google/callback', // not https
    'https://app.example.com/api/auth/google/callback?x=1',
    'https://app.example.com/api/auth/google/callback#x',
    'https://user:pw@app.example.com/api/auth/google/callback',
    'https://app.example.com/other',
    'javascript:alert(1)',
    'not a url',
  ];
  for (const b of bad) assert.throws(() => googleRedirectUri('https://app.example.com', b, true), /GOOGLE_REDIRECT_URI/, b);
  assert.throws(() => googleRedirectUri('http://localhost:3000', 'http://localhost:3000/api/auth/google/callback', true), /https/);
});

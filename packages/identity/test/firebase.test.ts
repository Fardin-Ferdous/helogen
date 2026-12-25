/**
 * Firebase Google sign-in: the ID-token checks, against fake Google keys that sign real RS256 tokens.
 * Attack tests are marked "attack:".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { FirebaseTokenVerifier, FIREBASE_KEYS_URL } from '../src/firebase.ts';

const PROJECT = 'helogen-trader';
const good = generateKeyPairSync('rsa', { modulusLength: 2048 });
const evil = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'fb-key-1';
let clock = Date.parse('2026-12-08T10:00:00Z');
const nowS = () => Math.floor(clock / 1000);
let calls = 0;
let down = false;
const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const fakeFetch = (async (url: string) => {
  calls++;
  assert.equal(url, FIREBASE_KEYS_URL);
  if (down) throw new Error('network');
  return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

function token(over: Record<string, unknown> = {}, o: { key?: typeof good.privateKey; kid?: string; alg?: string } = {}) {
  const head = Buffer.from(JSON.stringify({ alg: o.alg ?? 'RS256', kid: o.kid ?? KID, typ: 'JWT' })).toString('base64url');
  const c = {
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'FbUid123', auth_time: nowS() - 10, iat: nowS() - 5, exp: nowS() + 3600,
    email: 'Rafi@Gmail.com', email_verified: true, name: 'Rafi <b>Ahmed</b>',
    firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['109876543210987654321'], email: ['rafi@gmail.com'] } }, ...over,
  };
  const body = Buffer.from(JSON.stringify(c)).toString('base64url');
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(o.key ?? good.privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const v = () => new FirebaseTokenVerifier({ projectId: PROJECT, fetchImpl: fakeFetch, now: () => clock });

test('a fresh Google sign-in gives the Google account id, a lower-case email and a clean name', async () => {
  const r = await v().verify(token());
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.profile.subject, '109876543210987654321', 'Google id, not the Firebase uid');
    assert.equal(r.profile.email, 'rafi@gmail.com');
    assert.equal(r.profile.name, 'Rafi bAhmed/b');
  }
});

test('attack: forged, altered, wrong project, wrong algorithm, expired and stale tokens are refused', async () => {
  const ver = v();
  const code = async (t: unknown) => { const r = await ver.verify(t); return r.ok ? 'ok' : r.error; };
  assert.equal(await code(token({}, { key: evil.privateKey })), 'token', 'signed by someone else');
  const [h, , s] = token().split('.');
  const body = Buffer.from(JSON.stringify({ sub: 'x', aud: PROJECT })).toString('base64url');
  assert.equal(await code(`${h}.${body}.${s}`), 'token', 'claims swapped under a real signature');
  assert.equal(await code(token({ aud: 'other-project' })), 'token');
  assert.equal(await code(token({ iss: 'https://securetoken.google.com/other-project' })), 'token');
  assert.equal(await code(token({}, { alg: 'HS256' })), 'token');
  assert.equal(await code(token({}, { alg: 'none' })), 'token');
  assert.equal(await code(token({ exp: nowS() - 120 })), 'token', 'expired');
  assert.equal(await code(token({ iat: nowS() + 3600 })), 'token', 'issued in the future');
  assert.equal(await code(token({ auth_time: nowS() - 3600 })), 'stale', 'an old sign-in cannot open a session now');
  assert.equal(await code(token({ email_verified: false })), 'unverified_email');
  assert.equal(await code(token({ email: 'not an email' })), 'unverified_email');
  assert.equal(await code(token({ firebase: { sign_in_provider: 'password', identities: {} } })), 'provider', 'email/password sign-in is not Google');
  assert.equal(await code(token({ firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['../../x'] } } })), 'provider');
  assert.equal(await code(token({}, { kid: 'unknown' })), 'token');
  for (const junk of [null, 42, {}, '', 'a.b', 'a.b.c.d', `${'x'.repeat(5000)}`, 'e30.e30.e30']) assert.notEqual(await code(junk), 'ok');
});

test('keys: cached, fetched again on rotation at most once a minute, and the breaker fails fast when Google is down', async () => {
  calls = 0; down = false;
  const ver = v();
  assert.ok((await ver.verify(token())).ok);
  assert.ok((await ver.verify(token())).ok);
  assert.equal(calls, 1, 'cached');
  await ver.verify(token({}, { kid: 'rotated' }));
  await ver.verify(token({}, { kid: 'rotated' }));
  assert.equal(calls, 1, 'no new download inside a minute');
  // A cold verifier while Google is down: 'keys' (try again later), then the breaker stops calling.
  down = true; calls = 0;
  const cold = v();
  for (let i = 0; i < 3; i++) assert.equal((await cold.verify(token())).ok ? 'ok' : 'keys', 'keys');
  const before = calls;
  await cold.verify(token());
  assert.equal(calls, before, 'breaker open: no call');
  clock += 31_000; down = false;
  assert.ok((await cold.verify(token())).ok, 'recovers after the breaker closes');
});

test('config: a bad project id is refused at start', () => {
  assert.throws(() => new FirebaseTokenVerifier({ projectId: 'Bad Project!' }));
});

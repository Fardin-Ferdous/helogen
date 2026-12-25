import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { randomToken, sha256, safeEqual, FieldCipher } from '../src/crypto.ts';
import { hashPassword, verifyPassword, checkPassword, hibpChecker, type ScryptParams } from '../src/password.ts';
import { base32Encode, base32Decode, hotp, totp, verifyTotp, newTotpSecret, otpauthUri, newRecoveryCodes, hashRecoveryCode, stepAt } from '../src/totp.ts';
import { decodeCbor, verifyRegistration, verifyAssertion } from '../src/webauthn.ts';
import { authenticator, RP } from './fake-authenticator.ts';
import { MemoryStore, RateLimiter } from '../src/ratelimit.ts';

const FAST: ScryptParams = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };

/* ---------------- crypto ---------------- */
test('tokens are random, url-safe, >=128 bits', () => {
  const set = new Set(Array.from({ length: 1000 }, () => randomToken()));
  assert.equal(set.size, 1000);
  assert.match(randomToken(), /^[A-Za-z0-9_-]{43}$/);
  assert.throws(() => randomToken(8));
  assert.equal(sha256('a').length, 64);
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'ab'), false);
});

test('field cipher: round trip, bound to row, tamper-proof, key rotation', () => {
  const k1 = randomBytes(32).toString('base64');
  const k2 = randomBytes(32).toString('base64');
  const c1 = new FieldCipher({ k1 }, 'k1');
  const sealed = c1.encrypt('JBSWY3DPEHPK3PXP', 'user:1');
  assert.equal(c1.decrypt(sealed, 'user:1'), 'JBSWY3DPEHPK3PXP');
  assert.throws(() => c1.decrypt(sealed, 'user:2'), 'copied to another row must fail');
  const parts = sealed.split(':');
  parts[3] = Buffer.from('tampered').toString('base64url');
  assert.throws(() => c1.decrypt(parts.join(':'), 'user:1'));
  const short = sealed.split(':');
  short[2] = Buffer.from(short[2]!, 'base64url').subarray(0, 4).toString('base64url');
  assert.throws(() => c1.decrypt(short.join(':'), 'user:1'), /tag/i, 'a shortened tag (easier to forge) is refused');
  const c2 = new FieldCipher({ k1, k2 }, 'k2');
  assert.equal(c2.decrypt(sealed, 'user:1'), 'JBSWY3DPEHPK3PXP', 'old key still readable');
  assert.equal(c2.needsRotation(sealed), true);
  assert.throws(() => new FieldCipher({ k1: 'short' }, 'k1'));
});

/* ---------------- passwords ---------------- */
test('password hash and verify; unicode normalised', async () => {
  const h = await hashPassword('correct horse battery', FAST);
  assert.match(h, /^scrypt\$1\$4096\$8\$1\$/);
  assert.deepEqual(await verifyPassword('correct horse battery', h, FAST), { ok: true, needsRehash: false });
  assert.equal((await verifyPassword('correct horse batterY', h, FAST)).ok, false);
  const nfc = await hashPassword('café-password', FAST);
  assert.equal((await verifyPassword('café-password', nfc, FAST)).ok, true);
});

test('weak stored params are flagged for rehash', async () => {
  const h = await hashPassword('another good one', FAST);
  assert.deepEqual(await verifyPassword('another good one', h, { ...FAST, N: 2 ** 14 }), { ok: true, needsRehash: true });
});

test('malformed or hostile hashes never verify', async () => {
  for (const bad of ['', 'plain', 'scrypt$1$x$8$1$a$b', 'scrypt$1$2097152$8$1$AA$AA', 'bcrypt$...']) {
    assert.equal((await verifyPassword('x', bad)).ok, false, bad);
  }
});

test('default scrypt cost meets OWASP (N=2^17)', async () => {
  const t = Date.now();
  const h = await hashPassword('timing check password');
  assert.match(h, /^scrypt\$1\$131072\$8\$1\$/);
  assert.ok(Date.now() - t >= 20, 'hashing should take real work');
});

test('password policy (NIST: length, blocklist, no composition rules)', async () => {
  assert.deepEqual(await checkPassword('short'), ['too-short']);
  assert.deepEqual(await checkPassword('x'.repeat(65)), ['too-long', 'repetitive']);
  assert.deepEqual(await checkPassword('password123'), ['common']);
  assert.deepEqual(await checkPassword('sadia.rahman2026', { email: 'sadia.rahman@example.com' }), ['contains-email']);
  assert.deepEqual(await checkPassword('all lowercase words are fine'), []);
  assert.deepEqual(await checkPassword('২০২৬ বাংলা পাসওয়ার্ড'), [], 'any characters allowed');
});

test('breach check uses k-anonymity and fails open', async () => {
  let asked = '';
  const fakeFetch = (async (url: string) => {
    asked = url;
    const sha1 = createHash('sha1').update('hunter2hunter2').digest('hex').toUpperCase();
    return new Response(`0000000000000000000000000000000000A:1\r\n${sha1.slice(5)}:42\r\n`);
  }) as unknown as typeof fetch;
  const c = hibpChecker(fakeFetch);
  assert.equal(await c.count('hunter2hunter2'), 42);
  assert.match(asked, /\/range\/[0-9A-F]{5}$/, 'only 5 hex chars leave the server');
  assert.deepEqual(await checkPassword('hunter2hunter2', { breach: c }), ['breached']);
  const down = hibpChecker((async () => { throw new Error('offline'); }) as unknown as typeof fetch);
  assert.equal(await down.count('anything'), 0);
});

/* ---------------- TOTP ---------------- */
test('base32 round trip', () => {
  for (let i = 0; i < 50; i++) {
    const b = randomBytes(i);
    assert.deepEqual(base32Decode(base32Encode(b)), b);
  }
  assert.throws(() => base32Decode('1!'));
});

test('RFC 6238 test vector (SHA-1, T=59s)', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(hotp(secret, 1), '287082');
  assert.equal(totp(base32Encode(secret), 59_000), '287082');
});

test('TOTP accepts ±1 step, rejects replay and bad input', () => {
  const s = newTotpSecret();
  const now = 1_800_000_000_000;
  const code = totp(s, now);
  const step = verifyTotp(s, code, { nowMs: now });
  assert.equal(step, stepAt(now));
  assert.equal(verifyTotp(s, code, { nowMs: now, lastUsedStep: step }), null, 'same code twice is rejected');
  assert.equal(verifyTotp(s, totp(s, now - 30_000), { nowMs: now }), stepAt(now) - 1, 'previous step ok');
  assert.equal(verifyTotp(s, totp(s, now - 90_000), { nowMs: now }), null, 'too old');
  assert.equal(verifyTotp(s, '12345', { nowMs: now }), null);
  assert.equal(verifyTotp(s, 'abcdef', { nowMs: now }), null);
  assert.equal(verifyTotp(s, code.slice(0, 3) + ' ' + code.slice(3), { nowMs: now }), stepAt(now), 'spaces ok');
  assert.match(otpauthUri(s, 'sadia@example.com'), /^otpauth:\/\/totp\/Helogen%3Asadia%40example\.com\?secret=[A-Z2-7]+&issuer=Helogen/);
});

test('recovery codes: 10 unique, hashed, case and dash insensitive', () => {
  const { codes, hashes } = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0]!, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(hashRecoveryCode(codes[0]!.toLowerCase().replace('-', ' ')), hashes[0]);
  assert.ok(!hashes.some((h) => codes.some((c) => h.includes(c))));
});

/* ---------------- WebAuthn with a simulated authenticator ---------------- */
test('passkey registration and sign-in succeed', () => {
  const a = authenticator();
  const reg = verifyRegistration({ ...a.create('chal-1'), expectedChallenge: 'chal-1', rp: RP });
  assert.equal(reg.credentialId, a.credId.toString('base64url'));
  const r = verifyAssertion({ ...a.get('chal-2'), expectedChallenge: 'chal-2', rp: RP, publicKeyCose: reg.publicKeyCose, storedSignCount: reg.signCount });
  assert.equal(r.newSignCount, 1);
});

test('passkey attacks are rejected', () => {
  const a = authenticator();
  const reg = verifyRegistration({ ...a.create('c1'), expectedChallenge: 'c1', rp: RP });
  const base = { rp: RP, publicKeyCose: reg.publicKeyCose, storedSignCount: 5 };
  assert.throws(() => verifyRegistration({ ...a.create('c1', { origin: 'https://helogen.test.evil.com' }), expectedChallenge: 'c1', rp: RP }), /Origin/);
  assert.throws(() => verifyRegistration({ ...a.create('c1', { rpId: 'evil.com' }), expectedChallenge: 'c1', rp: RP }), /RP ID/);
  assert.throws(() => verifyRegistration({ ...a.create('c1', { flags: 0x41 }), expectedChallenge: 'c1', rp: RP }), /not verified/);
  assert.throws(() => verifyAssertion({ ...a.get('other'), expectedChallenge: 'c2', ...base }), /Challenge/);
  assert.throws(() => verifyAssertion({ ...a.get('c2', { type: 'webauthn.create' }), expectedChallenge: 'c2', ...base }), /type/);
  assert.throws(() => verifyAssertion({ ...a.get('c2', { flags: 0x04 }), expectedChallenge: 'c2', ...base }), /not present/);
  const ok = a.get('c3', { counterStep: 10 });
  assert.equal(verifyAssertion({ ...ok, expectedChallenge: 'c3', ...base }).newSignCount > 5, true);
  const tampered = { ...ok, signature: Buffer.from(ok.signature) };
  tampered.signature[tampered.signature.length - 1]! ^= 1;
  assert.throws(() => verifyAssertion({ ...tampered, expectedChallenge: 'c3', ...base }), /signature|Bad/i);
  // replaying an old assertion: counter not higher than stored
  assert.throws(() => verifyAssertion({ ...ok, expectedChallenge: 'c3', ...base, storedSignCount: 1000 }), /counter/);
  // a different key cannot sign for this credential
  const other = authenticator();
  assert.throws(() => verifyAssertion({ ...other.get('c4'), expectedChallenge: 'c4', ...base }), /signature/i);
});

test('CBOR decoder rejects hostile input', () => {
  assert.throws(() => decodeCbor(Buffer.from([0x9f])), /Indefinite/);
  assert.throws(() => decodeCbor(Buffer.from([0x5a, 0xff, 0xff, 0xff, 0xff])), /truncated/);
  let deep = Buffer.from([0x00]);
  for (let i = 0; i < 40; i++) deep = Buffer.concat([Buffer.from([0x81]), deep]);
  assert.throws(() => decodeCbor(deep), /deeply/);
});

/* ---------------- rate limits ---------------- */
test('sliding window limiter', async () => {
  let t = 1_000_000;
  const rl = new RateLimiter(new MemoryStore(() => t), () => t);
  const lim = { name: 't', max: 5, windowMs: 60_000 };
  for (let i = 0; i < 5; i++) assert.equal((await rl.hit(lim, 'a')).allowed, true);
  const blocked = await rl.hit(lim, 'a');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  assert.equal((await rl.hit(lim, 'b')).allowed, true, 'other subjects unaffected');
  t += 60_000 * 2 + 1;
  assert.equal((await rl.hit(lim, 'a')).allowed, true, 'recovers after the window');
  await rl.clear(lim, 'a');
  assert.equal(await rl.isBlocked(lim, 'a'), false);
});

/* ---------------- database retry ---------------- */
import { withRetry, isRetryable } from '../src/retry.ts';
test('serialization failures are retried; other errors are not', async () => {
  let calls = 0;
  const flaky = withRetry(async () => { if (++calls < 3) throw Object.assign(new Error('could not serialize access'), { code: '40001' }); return [{ ok: 1 }]; }, { baseMs: 1 });
  assert.deepEqual(await flaky('SELECT 1', []), [{ ok: 1 }]);
  assert.equal(calls, 3);
  let other = 0;
  const broken = withRetry(async () => { other++; throw new Error('syntax error'); }, { baseMs: 1 });
  await assert.rejects(broken('SELECT', []), /syntax/);
  assert.equal(other, 1, 'a real error is not retried');
  let always = 0;
  const stuck = withRetry(async () => { always++; throw new Error('deadlock detected'); }, { tries: 4, baseMs: 1 });
  await assert.rejects(stuck('SELECT', []), /deadlock/);
  assert.equal(always, 4, 'gives up after the limit');
  assert.equal(isRetryable({ code: '40P01' }), true);
});

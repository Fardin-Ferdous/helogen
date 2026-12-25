import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { IntegrationStore, INTEGRATIONS, cleanIntegrationInput, checkPublicUrl, maskValue, sealAad, integrationSlot } from '../src/integrations.ts';

// A small AES-GCM sealer (the apps use FieldCipher from @helogen/identity, the same idea).
const key = randomBytes(32);
const cipher = {
  encrypt(plain: string, aad: string) {
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
  },
  decrypt(sealed: string, aad: string) {
    const [iv, tag, ct] = sealed.split(':') as [string, string, string];
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url')); d.setAAD(Buffer.from(aad)); d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  },
};
const rows = (list: Record<string, unknown>[]) => async () => list;

test('every slot has a unique id, a group and checked fields', () => {
  const ids = INTEGRATIONS.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const i of INTEGRATIONS) {
    assert.ok(i.name && i.group && i.powers, i.id);
    if (i.kind === 'built' || i.kind === 'vendor') assert.ok(i.fields.length, `${i.id} has fields`);
  }
  // The free ones in use come prefilled.
  assert.equal(integrationSlot('binance')!.fields[0]!.default, 'https://data-api.binance.vision');
});

test('free services are on with no key; paid ones are empty until a key is there', async () => {
  const s = new IntegrationStore({ query: null, cipher, env: {} });
  assert.equal((await s.get('binance')).on, true);
  assert.equal((await s.get('binance')).sources.apiUrl, 'default');
  assert.equal((await s.get('hyperliquid')).on, true);
  assert.equal((await s.get('tradermade')).on, false);
  assert.equal(s.view('tradermade')!.state, 'empty');
  assert.equal(s.view('sanctions')!.state, 'free');
});

test('a saved key wins over the environment and is never shown in full', async () => {
  const k = 'TMkey_ABCDEFGH12345678';
  const s = new IntegrationStore({ query: rows([{ slot: 'tradermade', sealed: { apiKey: cipher.encrypt(k, sealAad('tradermade', 'apiKey')) }, enabled: true }]), cipher, env: { TRADERMADE_API_KEY: 'envkey12345678' } });
  const a = await s.get('tradermade');
  assert.equal(a.on, true);
  assert.equal(a.values.apiKey, k);
  assert.equal(a.sources.apiKey, 'saved');
  const v = s.view('tradermade')!;
  assert.equal(v.state, 'connected');
  assert.equal(v.fields[0]!.shown, '••••5678');
  assert.ok(!JSON.stringify(v).includes(k), 'the page view never holds the key');
});

test('environment fallback respects the provider gate (SMS_PROVIDER=bulksmsbd)', async () => {
  const env = { SMS_API_KEY: 'abcdefghijklmnop', SMS_SENDER_ID: 'HelogenTr' }; // secret-scan:allow fake test value
  assert.equal((await new IntegrationStore({ query: null, cipher, env }).get('sms')).on, false);
  const on = await new IntegrationStore({ query: null, cipher, env: { ...env, SMS_PROVIDER: 'bulksmsbd' } }).get('sms');
  assert.equal(on.on, true);
  assert.equal(on.sources.apiKey, 'env');
});

test('abuse: a value sealed for another slot or field, or tampered, is not used', async () => {
  const moved = cipher.encrypt('re_stolenkey1234567', sealAad('sms', 'apiKey')); // copied from the SMS row
  const s = new IntegrationStore({ query: rows([{ slot: 'email', sealed: { apiKey: moved, from: 'garbage' }, enabled: true }]), cipher, env: {} });
  const a = await s.get('email');
  assert.equal(a.on, false);
  assert.equal(a.values.apiKey, undefined);
});

test('abuse: switched off means off, even with a key in the environment', async () => {
  const s = new IntegrationStore({ query: rows([{ slot: 'tradermade', sealed: {}, enabled: false }]), cipher, env: { TRADERMADE_API_KEY: 'envkey12345678' } });
  const a = await s.get('tradermade');
  assert.equal(a.on, false);
  assert.equal(a.off, true);
  assert.equal(s.view('tradermade')!.state, 'off');
});

test('abuse: a database error keeps the last good copy and never leaks the error text', async () => {
  let fail = false; const errors: string[] = [];
  const k = 'TMkey_ABCDEFGH12345678';
  let t = 0;
  const s = new IntegrationStore({
    query: async () => { if (fail) throw new Error(`password=${k}`); return [{ slot: 'tradermade', sealed: { apiKey: cipher.encrypt(k, sealAad('tradermade', 'apiKey')) }, enabled: true }]; },
    cipher, env: {}, ttlMs: 10, now: () => t, onError: (m) => errors.push(m),
  });
  assert.equal((await s.get('tradermade')).on, true);
  fail = true; t = 100;
  assert.equal((await s.get('tradermade')).on, true, 'still the last good copy');
  assert.ok(errors.length && errors.every((e) => !e.includes(k)));
});

test('vendor slots save keys ahead but never count as connected', async () => {
  const s = new IntegrationStore({ query: rows([{ slot: 'nid_check', sealed: { apiUrl: cipher.encrypt('https://api.nid.example.com', sealAad('nid_check', 'apiUrl')), apiKey: cipher.encrypt('abcdefgh12345678', sealAad('nid_check', 'apiKey')) }, enabled: true }]), cipher, env: {} });
  assert.equal((await s.get('nid_check')).on, false);
  assert.equal(s.view('nid_check')!.state, 'saved');
});

test('input checks: blank secret keeps the saved one; bad values are refused with what to fix', () => {
  const ok = cleanIntegrationInput('sms', { apiKey: '', senderId: 'HelogenTr' });
  assert.ok(typeof ok === 'object');
  if (typeof ok !== 'object') return;
  assert.deepEqual(ok.keep, ['apiKey']);
  assert.equal(ok.set.senderId, 'HelogenTr');
  const masked = cleanIntegrationInput('email', { apiKey: 're_abcdefghijklmnopqrst', from: 'Helogen <no-reply@helogen.com>' }); // secret-scan:allow fake test value
  assert.ok(typeof masked === 'object' && masked.summary.apiKey === '••••qrst', 'the approver sees only a mask');
  assert.match(String(cleanIntegrationInput('email', { apiKey: 'sk_live_wrong123456' })), /Resend keys start with re_/); // secret-scan:allow fake test value
  assert.match(String(cleanIntegrationInput('sms', { senderId: 'has space!' })), /Sender ID/);
  assert.match(String(cleanIntegrationInput('sms', { apiKey: 'x'.repeat(301) })), /too long/);
  assert.match(String(cleanIntegrationInput('sms', {})), /at least one/);
  assert.match(String(cleanIntegrationInput('sanctions', { apiKey: 'abcdefgh' })), /nothing to save/);
  assert.match(String(cleanIntegrationInput('nope', {})), /nothing to save/);
  assert.match(String(cleanIntegrationInput('binance', { apiUrl: 'https://evil.example.com' })), /binance/i);
  // Keys never carry spaces or control characters (no header injection).
  assert.ok(typeof cleanIntegrationInput('tradermade', { apiKey: 'abc def ghi' }) === 'string');
  assert.ok(typeof cleanIntegrationInput('payouts', { apiSecret: 'abcdefgh\r\nX-Evil: 1' }) === 'string');
});

test('abuse: URLs must be https to a public host name', () => {
  assert.equal(checkPublicUrl('https://api.vendor.com/v1'), null);
  for (const bad of ['http://api.vendor.com', 'https://127.0.0.1', 'https://169.254.169.254/latest', 'https://localhost:3000', 'https://[::1]/', 'https://user:pw@api.vendor.com', 'https://db.internal', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', 'https://10.0.0.5']) {
    assert.ok(checkPublicUrl(bad), bad);
  }
});

test('mask shows at most the last 4 characters', () => {
  assert.equal(maskValue('short'), '••••');
  assert.equal(maskValue('abcdefghijkl1234'), '••••1234');
});

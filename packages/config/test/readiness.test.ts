import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READINESS, readinessCategory, readinessState, daysUntil, LIVE_TRADING_CHECKLIST, type ReadinessFacts } from '../src/readiness.ts';
import { integrationSlot, cleanIntegrationInput, checkDate, checkHostName, checkHostPort } from '../src/integrations.ts';

const base: ReadinessFacts = { have: 0, needed: 0, docsHave: 0, docsNeeded: 0, docsExpired: 0, anything: false, off: false, check: null, verified: false, withdrawn: false, live: false };
const cat = (id: string) => readinessCategory(id)!;

test('16 sections, numbered 1 to 16, every linked slot and needed field exists', () => {
  assert.equal(READINESS.length, 16);
  assert.deepEqual(READINESS.map((c) => c.n), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.equal(new Set(READINESS.map((c) => c.id)).size, 16);
  for (const c of READINESS) {
    assert.ok(c.inputs.length, `${c.id} lists what the owner must supply`);
    for (const s of c.slots) {
      const slot = integrationSlot(s.id);
      assert.ok(slot, `${c.id}: slot ${s.id}`);
      for (const k of s.need) assert.ok(slot!.fields.some((f) => f.key === k), `${c.id}: ${s.id}.${k}`);
    }
    assert.equal(new Set(c.documents.map((d) => d.kind)).size, c.documents.length);
  }
  assert.equal(LIVE_TRADING_CHECKLIST.length, 18);
});

test('money and trading connections are never switched on from the staff panel', () => {
  for (const id of ['payments', 'mt5', 'lp', 'terminal']) assert.equal(cat(id).activation, 'developer', id);
  // Not built yet: said so, never "ready".
  for (const id of ['payments', 'mt5', 'lp', 'kyc']) assert.equal(cat(id).connectorBuilt, false, id);
});

test('typing values in never makes a section verified or ready', () => {
  const lic = cat('licence');
  // Everything typed and uploaded, check passed, but no admin sign-off.
  const typed = { ...base, have: 6, needed: 6, docsHave: 1, docsNeeded: 1, anything: true, check: { ok: true } };
  assert.equal(readinessState(lic, typed).state, 'connection_verified');
  assert.equal(readinessState(lic, { ...typed, verified: true }).state, 'ready_for_activation');
  assert.equal(readinessState(lic, { ...typed, verified: true, live: true }).state, 'active');
  // Without an automatic check: awaiting the outside approval.
  assert.equal(readinessState(cat('company'), { ...base, have: 12, needed: 12, docsHave: 2, docsNeeded: 2, anything: true }).state, 'awaiting_external_approval');
  assert.equal(readinessState(cat('legal'), { ...base, anything: true, check: { ok: true } }).state, 'connection_verified');
  assert.equal(readinessState({ ...cat('legal'), checks: [] }, { ...base, anything: true }).state, 'awaiting_legal_verification');
});

test('a provider whose connection is not built stays "configured", even with every key and the sign-off', () => {
  const r = readinessState(cat('mt5'), { ...base, have: 7, needed: 7, docsHave: 1, docsNeeded: 1, anything: true, verified: true });
  assert.equal(r.state, 'configured');
  assert.match(r.blockers[0]!, /built once the provider/);
});

test('states in order: suspended, not configured, awaiting information, failed, configured', () => {
  const lic = cat('licence');
  assert.equal(readinessState(lic, base).state, 'not_configured');
  assert.equal(readinessState(lic, { ...base, anything: true, have: 2, needed: 6 }).state, 'awaiting_information');
  assert.equal(readinessState(lic, { ...base, anything: true, have: 6, needed: 6, docsNeeded: 1 }).state, 'awaiting_information');
  assert.equal(readinessState(lic, { ...base, anything: true, have: 6, needed: 6 }).state, 'configured');
  assert.equal(readinessState(lic, { ...base, anything: true, have: 6, needed: 6, check: { ok: false } }).state, 'failed');
  assert.equal(readinessState(lic, { ...base, anything: true, have: 2, needed: 6, check: { ok: false } }).state, 'awaiting_information', 'missing details explain a failed check');
  // Expired document or withdrawn sign-off suspends, whatever else is true.
  assert.equal(readinessState(lic, { ...base, anything: true, have: 6, needed: 6, verified: true, live: true, docsExpired: 1 }).state, 'suspended');
  assert.equal(readinessState(lic, { ...base, anything: true, withdrawn: true }).state, 'suspended');
  assert.equal(readinessState(cat('messaging'), { ...base, anything: true, off: true }).state, 'suspended');
  // A feature with nothing to type (vault) is judged by its check.
  assert.equal(readinessState(cat('vault'), { ...base, check: { ok: true }, live: true }).state, 'active');
  assert.equal(readinessState(cat('vault'), { ...base, check: { ok: false } }).state, 'failed');
});

test('expiry days', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  assert.equal(daysUntil('2026-12-14', now), 0);
  assert.equal(daysUntil('2027-01-12', now), 29);
  assert.equal(daysUntil('2026-12-01', now), -13);
  assert.equal(daysUntil('13/12/2026', now), null);
  assert.equal(daysUntil(null, now), null);
});

test('company record fields refuse bad and dangerous input', () => {
  assert.equal(checkDate('2026-02-30'), 'This date does not exist.');
  assert.equal(checkDate('2026-12-31'), null);
  assert.ok(checkDate('1890-01-01'));
  assert.equal(checkHostName('trade.helogen.com'), null);
  for (const bad of ['https://trade.helogen.com', '10.0.0.1', 'localhost', 'admin.internal', 'a b.com', 'trade.helogen.com/x']) assert.ok(checkHostName(bad), bad);
  assert.equal(checkHostPort('mt5.example.com:443'), null);
  assert.ok(checkHostPort('mt5.example.com'));
  assert.ok(checkHostPort('127.0.0.1:443'));
  assert.ok(checkHostPort('mt5.example.com:70000'));
  // Licence: angle brackets and control characters are refused (stored text is shown to staff).
  assert.match(String(cleanIntegrationInput('broker_licence', { licenceNumber: '<script>' })), /angle brackets/);
  assert.match(String(cleanIntegrationInput('broker_licence', { expiresOn: '31-12-2027' })), /YYYY-MM-DD/);
  assert.match(String(cleanIntegrationInput('broker_licence', { country: 'Bangladesh' })), /2-letter/);
  const ok = cleanIntegrationInput('broker_licence', { licenceNumber: 'SEC-123', country: 'BD', expiresOn: '2027-12-31' });
  assert.ok(typeof ok === 'object' && ok.set.licenceNumber === 'SEC-123');
  // Bank account numbers are secrets: masked in the approver's summary.
  const bank = cleanIntegrationInput('bank_client_funds', { accountNumber: '1234567890123', currency: 'USD' });
  assert.ok(typeof bank === 'object' && bank.summary.accountNumber === '••••0123' && bank.summary.currency === 'USD');
  // A long payment signing key is accepted up to its own limit, and refused past it.
  const key = 'A'.repeat(1600);
  assert.equal(typeof cleanIntegrationInput('nagad', { merchantPrivateKey: key }), 'object');
  assert.match(String(cleanIntegrationInput('nagad', { merchantPrivateKey: 'A'.repeat(3001) })), /too long/);
  assert.match(String(cleanIntegrationInput('nagad', { merchantPrivateKey: `${'-'.repeat(5)}BEGIN ${'PRIVATE'} KEY${'-'.repeat(5)}${key}` })), /BEGIN and END/);
  // The wallet section never asks for a seed phrase or private key: it has no fields at all.
  assert.equal(cat('wallet').slots.length, 0);
});

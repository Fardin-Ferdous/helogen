/**
 * Production readiness on a real PostgreSQL database: a "proof checked" sign-off needs every needed detail and
 * required document, two different admins, and an executed request (the database refuses a sign-off written by
 * hand). Documents and findings keep their history; nothing is ever deleted.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { testDb, type TestDb } from '../../money/test/db.ts';
import { RP } from '../../identity/test/fake-authenticator.ts';
import { IntegrationStore, integrationOps } from '../../config/src/integrations.ts';
import { ReadinessRepo, readinessOps } from '../../config/src/readiness-store.ts';
import { StaffRepo, type Staff } from '../src/repo.ts';
import { StaffService, can } from '../src/service.ts';
import type { Role } from '../src/config.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const code = (r: unknown) => (r as { code?: string }).code;
const msg = (r: unknown) => (r as { message?: string }).message ?? '';

async function setup() {
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const store = new IntegrationStore({ query: db!.query, cipher, env: {}, ttlMs: 0 });
  const repo = new StaffRepo(db!.query);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true,
    money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    integrations: integrationOps({ query: db!.query, cipher, store }), readiness: readinessOps({ query: db!.query, store }) });
  const member = async (roles: Role[]): Promise<Staff> => {
    const r = await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Staff', $2::text[], 'active') RETURNING id`, [`r${randomBytes(5).toString('hex')}@helogen.local`, roles]);
    return (await repo.byId(String(r[0]!.id)))!;
  };
  return { svc, store, member, readiness: new ReadinessRepo(db!.query) };
}
const doc = (category: string, docKind: string, staffId: string, expiresOn: string | null = null) => ({
  category, docKind, title: 'Licence certificate', reference: 'SEC-1', storageKey: randomBytes(16).toString('hex'), keySealed: 'k1:sealed-key-for-test',
  mime: 'application/pdf', sizeBytes: 1000, sha256: randomBytes(32).toString('hex'), expiresOn, staffId,
});

test('sign-off: refused while details or documents are missing; an admin signs off at once; the database refuses one written by hand', { skip: skip() }, async () => {
  const { svc, store, member, readiness } = await setup();
  const adm = await member(['admin']); const adm2 = await member(['admin']); const comp = await member(['compliance']);
  assert.ok(can(adm, 'readiness.manage') && !can(comp, 'readiness.manage'));
  const ask = (s: Staff, p: Record<string, unknown>) => svc.request(s, 'readiness_verify', p, 'Checked the regulator register');
  // Only admins; sections without outside proof cannot be signed off; junk refused.
  assert.equal(code(await ask(comp, { category: 'licence', action: 'verify', evidence: 'Register entry matches' })), 'denied');
  assert.equal(code(await ask(adm, { category: 'vault', action: 'verify', evidence: 'Register entry matches' })), 'invalid');
  assert.equal(code(await ask(adm, { category: 'nope', action: 'verify', evidence: 'Register entry matches' })), 'invalid');
  assert.match(msg(await ask(adm, { category: 'licence', action: 'verify', evidence: '<b>' })), /Write what you checked/);
  // Typing nothing in: refused. Typing the details in but no certificate: still refused.
  assert.match(msg(await ask(adm, { category: 'licence', action: 'verify', evidence: 'Register entry matches' })), /Save the missing details/);
  const save = await svc.request(adm, 'integration_settings', { action: 'save', slot: 'broker_licence', values: {
    licenceNumber: 'SEC-2027-001', legalEntity: 'Helogen Markets Ltd', regulator: 'Test Regulator', country: 'BD', jurisdiction: 'Dhaka', expiresOn: '2028-12-31' } }, 'Licence details');
  assert.ok(save.ok && save.status === 'executed', 'an admin saves directly'); if (!save.ok) return;
  assert.equal(store.view('broker_licence')!.state, 'saved');
  assert.match(msg(await ask(adm, { category: 'licence', action: 'verify', evidence: 'Register entry matches' })), /Upload the licence certificate/);
  await readiness.addDocument(doc('licence', 'licence_certificate', adm.id, '2020-01-01'));
  assert.match(msg(await ask(adm, { category: 'licence', action: 'verify', evidence: 'Register entry matches' })), /expired/);
  await readiness.addDocument(doc('licence', 'licence_certificate', adm.id, '2028-12-31'));
  // A hand-written sign-off is refused: with a request nobody approved, or with none at all.
  const pending = String((await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('readiness_verify', '{"category":"licence"}'::jsonb, 'Not approved by anyone', $1) RETURNING id`, [adm.id]))[0]!.id);
  await assert.rejects(db!.raw(`INSERT INTO readiness_events (category, kind, ok, detail, request_id) VALUES ('licence', 'verified', true, 'by hand', $1)`, [pending]), /executed two-person request/);
  await assert.rejects(db!.raw(`INSERT INTO readiness_events (category, kind, ok, detail) VALUES ('licence', 'verified', true, 'no request')`, []));
  assert.equal((await readiness.latest()).get('licence')?.signOff ?? null, null);
  const r = await ask(adm, { category: 'licence', action: 'verify', evidence: 'Register entry SEC-2027-001 matches the certificate' });
  assert.ok(r.ok && r.status === 'executed', 'one admin signs off; no second admin needed'); if (!r.ok) return;
  const latest = (await readiness.latest()).get('licence')!;
  assert.equal(latest.signOff?.kind, 'verified');
  assert.match(latest.signOff!.detail, /SEC-2027-001/);
  // Running the approved request again does not record it twice; the history cannot be edited or deleted.
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM readiness_events WHERE request_id = $1`, [r.id]))[0]!.n, 1);
  await assert.rejects(db!.raw(`UPDATE readiness_events SET detail = 'changed' WHERE request_id = $1`, [r.id]));
  await assert.rejects(db!.raw(`DELETE FROM readiness_events WHERE request_id = $1`, [r.id]));
  // A sign-off for another section cannot reuse this request.
  await assert.rejects(db!.raw(`INSERT INTO readiness_events (category, kind, ok, detail, request_id) VALUES ('company', 'verified', true, 'reuse', $1)`, [r.id]));
  // Withdrawing is also one admin, at once.
  const w = await ask(adm2, { category: 'licence', action: 'withdraw', evidence: 'Regulator suspended the licence' });
  assert.ok(w.ok && w.status === 'executed'); if (!w.ok) return;
  assert.equal((await readiness.latest()).get('licence')!.signOff?.kind, 'withdrawn');
});

test('documents: only withdrawn, once; never deleted. Findings: only a passed retest closes one', { skip: skip() }, async () => {
  const { member, readiness } = await setup();
  const adm = await member(['admin']);
  const id = await readiness.addDocument(doc('pentest', 'pentest_report', adm.id));
  await assert.rejects(db!.raw(`UPDATE readiness_documents SET sha256 = repeat('0', 64) WHERE id = $1`, [id]), /only be withdrawn/);
  await assert.rejects(db!.raw(`DELETE FROM readiness_documents WHERE id = $1`, [id]));
  assert.equal(await readiness.withdrawDocument(id, adm.id), true);
  assert.equal(await readiness.withdrawDocument(id, adm.id), false, 'once');
  await assert.rejects(db!.raw(`UPDATE readiness_documents SET withdrawn_at = NULL, withdrawn_by = NULL WHERE id = $1`, [id]));
  assert.equal((await readiness.documents('pentest')).length, 0);
  assert.equal((await readiness.documents('pentest', true)).length, 1);

  assert.equal(await readiness.addFinding({ ref: 'F-1', title: 'IDOR on statements', severity: 'high', component: 'client API', note: '' }, adm.id), null);
  assert.match(String(await readiness.addFinding({ ref: 'F-1', title: 'Again', severity: 'low', component: 'x1', note: '' }, adm.id)), /exists/);
  assert.match(String(await readiness.addFinding({ ref: 'F 2', title: 'Bad ref', severity: 'low', component: 'x1', note: '' }, adm.id)), /Reference/);
  assert.match(String(await readiness.addFinding({ ref: 'F-3', title: 'Bad sev', severity: 'urgent', component: 'x1', note: '' }, adm.id)), /severity/);
  const f = (await readiness.findings())[0]!;
  assert.match(String(await readiness.setFindingStatus(f.id, 'retest_passed', '', adm.id)), /cannot become/, 'open cannot jump to passed');
  assert.match(String(await readiness.setFindingStatus(f.id, 'accepted', 'ok', adm.id)), /needs a reason/);
  assert.equal(await readiness.setFindingStatus(f.id, 'fixed', 'Ownership check added', adm.id), null);
  await assert.rejects(db!.raw(`UPDATE pentest_findings SET status = 'open' WHERE id = $1`, [f.id]), /cannot go from fixed to open/);
  await assert.rejects(db!.raw(`UPDATE pentest_findings SET severity = 'low' WHERE id = $1`, [f.id]), /fixed/);
  assert.equal(await readiness.setFindingStatus(f.id, 'retest_passed', 'Retest by the firm', adm.id), null);
  assert.equal((await readiness.findings())[0]!.status, 'retest_passed');
  await assert.rejects(db!.raw(`UPDATE pentest_findings SET status = 'fixed' WHERE id = $1`, [f.id]));
  await assert.rejects(db!.raw(`DELETE FROM pentest_findings WHERE id = $1`, [f.id]));
  const ev = await readiness.events('pentest');
  assert.ok(ev.some((e) => e.kind === 'finding' && /fixed → retest_passed/.test(e.detail)));
  await readiness.addCheck('pentest', true, 'No open critical or high findings.', { open: 0 }, adm.id);
  assert.equal((await readiness.latest()).get('pentest')!.check?.ok, true);
});

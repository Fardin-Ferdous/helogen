/**
 * Verification + AML on a real PostgreSQL database, wired into the real MoneyService exactly like the app.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { testDb, newUser, pool, type TestDb } from '../../money/test/db.ts';
import { KycRepo } from '../src/repo.ts';
import { KycService } from '../src/service.ts';
import { MemoryBlobStore } from '../src/blobs.ts';
import { SignatureScanner } from '../src/scan.ts';
import { LinkSigner } from '../src/links.ts';
import { ListScreener } from '../src/screening.ts';
import { ManualKycVendor } from '../src/vendor.ts';
import { jpeg, pdf, png, EICAR } from './fixtures.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

const key = () => randomBytes(16).toString('hex');
let nowMs = Date.now();
const sms: { to: string; text: string }[] = [];
const vendor = new ManualKycVendor();
const blobs = new MemoryBlobStore();
const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
let kyc: KycService, money: MoneyService, psp: DemoPsp, kycRepo: KycRepo, staffId = '';
if (db) {
  kycRepo = new KycRepo(db.query);
  kyc = new KycService({ repo: kycRepo, cipher, blobs, scanner: new SignatureScanner(), links: new LinkSigner(randomBytes(32).toString('hex')), screener: new ListScreener(), vendor,
    sms: { send: async (to, text) => { sms.push({ to, text }); } }, pepper: randomBytes(32).toString('hex'), now: () => nowMs });
  staffId = String((await db.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Test Officer', ARRAY['compliance'], 'active') RETURNING id`, [`officer.${key()}@helogen.local`]))[0]!.id);
  psp = new DemoPsp(randomBytes(32).toString('hex'));
  money = new MoneyService({ repo: new LedgerRepo(db.query), providers: [psp], controls: { paused: () => false, flag: () => false }, approvalLimitMinor: { USD: 100_000_000n }, compliance: kyc });
}

const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const code = (r: unknown) => (r as { code?: string }).code;
const actorFor = async (): Promise<MoneyActor> => ({ user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null });
const wallet = async (a: MoneyActor) => (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
const PROFILE = { firstName: 'Rahima', lastName: 'Akter', dateOfBirth: '1990-04-12', nationality: 'BD', residence: 'BD', address: '12 Lake Road', city: 'Dhaka', postalCode: '1207',
  employment: 'employed', income: '10k_50k', netWorth: '10k_50k', sourceOfFunds: 'salary', experience: 'under_1y', purpose: 'speculation' };

// Every test customer gets their own number (a shared number is an AML signal, tested below).
const newPhone = () => `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
async function phone(a: MoneyActor, number = newPhone()) {
  assert.ok((await kyc.sendPhoneCode(a.user.id, number)).ok);
  const c = sms.at(-1)!.text.match(/\d{6}/)![0];
  assert.ok((await kyc.verifyPhone(a.user.id, c)).ok);
}
async function basic(a: MoneyActor, profile: Record<string, string> = PROFILE) {
  await phone(a);
  const r = await kyc.saveProfile(a.user.id, profile);
  assert.ok(r.ok, show(r));
}
// Every NID gets its own number (one NID can belong to one customer only, tested below).
const newNid = () => String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999));
/** A compliance officer decides the check, typing the profile name as "printed on the card". */
async function decide(sub: { id: string; userId: string }, approve: boolean, over: { nameOnCard?: string; nidNumber?: string } = {}) {
  const p = await kyc.profile(sub.userId);
  const r = await kyc.decideIdentity(staffId, sub.id, approve
    ? { approve: true, nameOnCard: over.nameOnCard ?? `${p?.firstName} ${p?.lastName}`, nidNumber: over.nidNumber ?? newNid() }
    : { approve: false, reason: 'Photo is blurry' });
  return r.ok ? 'ok' : r.code;
}
async function submitDoc(a: MoneyActor, kind: 'identity' | 'residence' = 'identity') {
  const files: { id: string; side: string }[] = [];
  for (const side of kind === 'identity' ? ['front', 'back'] : ['page']) {
    const up = await kyc.upload(a.user.id, { side, bytes: kind === 'identity' ? jpeg() : pdf(`/Title (${key()})`) });
    assert.ok(up.ok, show(up));
    if (!up.ok) throw new Error();
    files.push({ id: up.document.id, side });
  }
  const s = await kyc.submit(a.user.id, { kind, docType: kind === 'identity' ? 'nid' : 'utility_bill', files });
  assert.ok(s.ok, show(s));
  if (!s.ok) throw new Error();
  return s.submission;
}
async function full(a: MoneyActor, profile: Record<string, string> = PROFILE) {
  await basic(a, profile);
  assert.equal(await decide(await submitDoc(a), true), 'ok');
  assert.equal((await kyc.status(a.user.id)).level, 'full');
}
async function deposit(a: MoneyActor, amount: string, method = 'demo_bank') {
  const w = await wallet(a);
  const r = await money.startDeposit(a, { accountId: w.id, amount, method, idempotencyKey: key() });
  if (!r.ok) return r;
  const hook = psp.finishPayment(r.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  return r;
}
const cases = async (a: MoneyActor) => (await kyc.openCases(a.user.id)).map((c) => `${c.rule}:${c.severity}`).sort();

test('levels: an account can be opened at once, but deposits, transfers, withdrawals and trading wait for the NID approval', { skip: skip() }, async () => {
  const a = await actorFor();
  assert.equal((await kyc.status(a.user.id)).level, 'none');
  assert.equal(code(await deposit(a, '100')), 'kyc_level');
  await basic(a);
  const st = await kyc.status(a.user.id);
  assert.equal(st.level, 'basic');
  assert.deepEqual(st.steps, { email: 'done', phone: 'done', profile: 'done', identity: 'todo', residence: 'todo' });
  assert.equal(code(await deposit(a, '100')), 'kyc_level', 'phone + profile are not enough any more');
  const w = await wallet(a);
  assert.equal((await kyc.allowance(a.user.id)).withdraw, 'verify');
  assert.equal((await kyc.allowance(a.user.id)).tradingPaused, true);
  assert.equal((await kyc.allowance(a.user.id)).transfer, 'verify');
  const sub = await submitDoc(a);
  assert.equal((await kyc.status(a.user.id)).steps.identity, 'pending');
  assert.equal(code(await deposit(a, '100')), 'kyc_level', 'still waiting for a person to check it');
  assert.equal(await decide(sub, true), 'ok');
  assert.equal((await kyc.status(a.user.id)).level, 'full', 'proof of address is not needed');
  assert.equal((await kyc.allowance(a.user.id)).tradingPaused, false);
  assert.ok((await deposit(a, '3000', 'demo_card')).ok);
  assert.ok((await money.requestWithdrawal(a, { accountId: w.id, amount: '50', route: 'Test card •••• 4242', idempotencyKey: key() })).ok);
});

test('NID review: the name must match exactly, the number must be a NID, one NID per customer, a reason to reject', { skip: skip() }, async () => {
  const a = await actorFor();
  await basic(a);
  const sub = await submitDoc(a);
  assert.equal(await decide(sub, true, { nameOnCard: 'Rahima Akhter' }), 'name_mismatch', 'one letter different');
  assert.equal(await decide(sub, true, { nameOnCard: 'Rahima' }), 'name_mismatch', 'part of the name');
  assert.equal(await decide(sub, true, { nameOnCard: 'Akter Rahima' }), 'name_mismatch', 'words swapped');
  assert.equal(await decide(sub, true, { nameOnCard: '' }), 'name_mismatch');
  assert.equal(await decide(sub, true, { nidNumber: '12345' }), 'nid_format');
  assert.equal(await decide(sub, true, { nidNumber: '1234567890; DROP TABLE users' }), 'nid_format');
  assert.equal((await kyc.decideIdentity(staffId, sub.id, { approve: false, reason: 'no' })).ok, false, 'a reason is needed');
  assert.equal((await kyc.decideIdentity(staffId, sub.id, { approve: false, reason: '<script>x</script> bad' })).ok, false);
  assert.equal((await kyc.status(a.user.id)).steps.identity, 'pending', 'nothing changed by the refused tries');
  const nid = newNid();
  assert.equal(await decide(sub, true, { nameOnCard: '  rahima   AKTER ', nidNumber: `${nid.slice(0, 4)} ${nid.slice(4)}` }), 'ok', 'letter case and spaces do not matter');
  assert.equal(await decide(sub, true), 'not_found', 'a decision is final');
  const row = (await db!.raw(`SELECT doc_number_hash, name_on_doc_sealed, decided_by FROM kyc_submissions WHERE id = $1`, [sub.id]))[0]!;
  assert.ok(!JSON.stringify(row).includes(nid) && !JSON.stringify(row).includes('Rahima'), 'number and name are not readable in the database');
  assert.equal(String(row.decided_by), staffId, 'who decided is recorded');

  const b = await actorFor();
  await basic(b);
  const subB = await submitDoc(b);
  assert.equal(await decide(subB, true, { nidNumber: nid }), 'nid_used', 'the same NID for a second customer');
  assert.deepEqual(await cases(b), ['document_reuse:block']);
  assert.equal((await kyc.status(b.user.id)).steps.identity, 'pending');

  const c = await actorFor();
  await basic(c);
  const subC = await submitDoc(c);
  assert.equal(await decide(subC, false), 'ok');
  const st = await kyc.status(c.user.id);
  assert.equal(st.steps.identity, 'rejected');
  assert.equal(st.rejectReasons.identity, 'Photo is blurry');
  assert.equal(await decide(await submitDoc(c), true), 'ok', 'can try again after a rejection');
});

test('race: the same NID approved for two customers at once goes through once only', { skip: skip() }, async () => {
  const subs = [];
  for (let i = 0; i < 4; i++) { const a = await actorFor(); await basic(a); subs.push(await submitDoc(a)); }
  const nid = newNid();
  const rs = await pool(subs.map((x) => () => decide(x, true, { nidNumber: nid })), 4);
  assert.equal(rs.filter((r) => r === 'ok').length, 1, show(rs));
  assert.ok(rs.every((r) => r === 'ok' || r === 'nid_used'), show(rs));
  const one = subs[0]!;
  const twice = await pool([() => decide(one, true), () => decide(one, false)], 2);
  assert.ok(twice.filter((r) => r === 'ok').length <= 1, show(twice));
});

test('phone: wrong codes are counted (5 max), a code works once, a new number needs a new check', { skip: skip() }, async () => {
  const a = await actorFor();
  assert.equal(code(await kyc.sendPhoneCode(a.user.id, '01712345678')), 'phone', 'needs country code');
  assert.equal(code(await kyc.sendPhoneCode(a.user.id, '+8801712345678; DROP TABLE users')), 'phone');
  assert.ok((await kyc.sendPhoneCode(a.user.id, '+8801712345678')).ok);
  const right = sms.at(-1)!.text.match(/\d{6}/)![0];
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(code(await kyc.verifyPhone(a.user.id, wrong)), 'code');
  assert.equal(code(await kyc.verifyPhone(a.user.id, right)), 'too_many', 'even the right code is refused after 5 wrong tries');
  assert.ok((await kyc.sendPhoneCode(a.user.id, '+8801712345678')).ok);
  const fresh = sms.at(-1)!.text.match(/\d{6}/)![0];
  assert.ok((await kyc.verifyPhone(a.user.id, fresh)).ok);
  assert.equal(code(await kyc.verifyPhone(a.user.id, fresh)), 'code', 'a code works only once');
  assert.equal((await kyc.status(a.user.id)).steps.phone, 'done');
  assert.equal(await kyc.phoneOnFile(a.user.id), '+8801712345678');
  assert.ok(!(String((await db!.raw(`SELECT phone_sealed FROM kyc_profiles WHERE user_id = $1`, [a.user.id]))[0]!.phone_sealed)).includes('1712345678'), 'stored sealed');
  assert.ok((await kyc.sendPhoneCode(a.user.id, '+8801899999999')).ok);
  assert.equal((await kyc.status(a.user.id)).steps.phone, 'todo', 'changing the number un-verifies it');
  // Expired code
  const c2 = sms.at(-1)!.text.match(/\d{6}/)![0];
  await db!.raw(`UPDATE kyc_profiles SET phone_code_expires = now() - interval '1 minute' WHERE user_id = $1 RETURNING user_id`, [a.user.id]);
  assert.equal(code(await kyc.verifyPhone(a.user.id, c2)), 'expired');
});

test('profile: checked, stored sealed, locked once identity is verified', { skip: skip() }, async () => {
  const a = await actorFor();
  const bad = async (over: Record<string, string>, field: string) => {
    const r = await kyc.saveProfile(a.user.id, { ...PROFILE, ...over }) as { ok: boolean; fields?: Record<string, string> };
    assert.equal(r.ok, false, field); assert.ok(r.fields?.[field], `${field}: ${show(r)}`);
  };
  await bad({ dateOfBirth: '2015-01-01' }, 'dateOfBirth');
  await bad({ dateOfBirth: '2001-02-30' }, 'dateOfBirth');
  await bad({ firstName: 'R4hima' }, 'firstName');
  await bad({ address: '<img src=x onerror=alert(1)>' }, 'address');
  await bad({ address: 'Road ‮evil' }, 'address');
  await bad({ residence: 'XX' }, 'residence');
  await bad({ income: 'lots' }, 'income');
  await basic(a);
  assert.deepEqual(await kyc.profile(a.user.id), PROFILE);
  const row = (await db!.raw(`SELECT * FROM kyc_profiles WHERE user_id = $1`, [a.user.id]))[0]!;
  assert.ok(!JSON.stringify(row).includes('Rahima') && !JSON.stringify(row).includes('Lake Road') && !JSON.stringify(row).includes('salary'), 'nothing readable in the database');
  const other = await actorFor();
  assert.throws(() => cipher.decrypt(String(row.personal_sealed), `kyc-personal:${other.user.id}`), 'sealed data copied to another user does not open');
  assert.equal(await decide(await submitDoc(a), true), 'ok');
  assert.equal(code(await kyc.saveProfile(a.user.id, { ...PROFILE, lastName: 'Someone Else' })), 'locked');
});

test('attack: uploads of the wrong kind, viruses and floods are refused; nothing is stored for them', { skip: skip() }, async () => {
  const a = await actorFor();
  const before = blobs.files.size;
  const up = (bytes: Buffer, side: unknown = 'page') => kyc.upload(a.user.id, { side, bytes });
  assert.equal(code(await up(Buffer.from('MZ' + 'x'.repeat(500), 'latin1'))), 'file');
  assert.equal(code(await up(Buffer.from('<svg onload=alert(1)>'))), 'file');
  assert.equal(code(await up(jpeg({ comment: '<script>x</script>' }))), 'file');
  assert.equal(code(await up(pdf('/OpenAction << /S /JavaScript /JS (x) >>'))), 'file');
  assert.equal(code(await up(Buffer.concat([png(), Buffer.from(EICAR)]))), 'file', 'virus glued after a PNG fails the structure check first');
  assert.equal(code(await up(Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(EICAR), Buffer.from('\n%%EOF\n')]))), 'virus', 'the test virus inside a valid-looking PDF');
  assert.equal(code(await up(jpeg(), '../../etc')), 'side');
  assert.equal(blobs.files.size, before, 'nothing refused was stored');
  for (let i = 0; i < 6; i++) assert.ok((await up(jpeg())).ok);
  assert.equal(code(await up(jpeg())), 'rate', 'at most 6 files waiting to be sent for checking');
  const events = (await db!.raw(`SELECT kind FROM kyc_events WHERE user_id = $1`, [a.user.id])).map((r) => String(r.kind));
  assert.ok(events.includes('document.refused') && events.includes('document.virus'));
});

test('submissions: right sides only, own files only, one pending per kind (also when racing)', { skip: skip() }, async () => {
  const a = await actorFor(); const b = await actorFor();
  const idUp = async (who: MoneyActor, side = 'page') => { const r = await kyc.upload(who.user.id, { side, bytes: jpeg() }); assert.ok(r.ok); return r.ok ? r.document.id : ''; };
  const front = await idUp(a, 'front');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: front, side: 'front' }] })), 'steps', 'phone + profile first');
  await basic(a);
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: front, side: 'front' }] })), 'sides', 'the NID needs the back too');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'utility_bill', files: [{ id: front, side: 'page' }] })), 'doc_type');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: '__proto__', files: [] })), 'doc_type');
  const theirs = await idUp(b, 'back');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: front, side: 'front' }, { id: theirs, side: 'back' }] })), 'sides', 'attack: someone else\'s file');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: front, side: 'front' }, { id: front, side: 'back' }] })), 'sides', 'same file twice');
  const back = await idUp(a, 'back');
  const tries = await pool(Array.from({ length: 5 }, () => () => kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: front, side: 'front' }, { id: back, side: 'back' }] })), 5);
  assert.equal(tries.filter((r) => r.ok).length, 1, show(tries.map((r) => (r.ok ? 'ok' : code(r)))));
  assert.equal((await kyc.status(a.user.id)).steps.identity, 'pending');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'nid', files: [{ id: await idUp(a, 'front'), side: 'front' }, { id: await idUp(a, 'back'), side: 'back' }] })), 'pending');
  assert.equal(code(await kyc.submit(a.user.id, { kind: 'identity', docType: 'passport', files: [{ id: await idUp(a), side: 'page' }] })), 'doc_type', 'only the NID is taken');
});

test('no self-approval: webhooks are refused, and the database keeps every decision as it was made', { skip: skip() }, async () => {
  const a = await actorFor();
  await basic(a);
  const sub = await submitDoc(a);
  const forged = JSON.stringify({ type: 'check.completed', ref: sub.vendorRef, decision: { status: 'approved' } });
  assert.equal(await kyc.handleWebhook('manual', forged, { signature: 'f'.repeat(64), timestamp: String(Math.floor(nowMs / 1000)) }), 'rejected');
  assert.equal(await kyc.handleWebhook('demo', forged, { signature: 'f'.repeat(64), timestamp: String(Math.floor(nowMs / 1000)) }), 'rejected');
  assert.equal((await kyc.status(a.user.id)).steps.identity, 'pending');
  await assert.rejects(db!.raw(`UPDATE kyc_submissions SET status = 'approved', decided_at = now() WHERE id = $1 RETURNING id`, [sub.id]), /decided_by|check|violates/, 'approving without a staff member is refused');
  assert.equal(await decide(sub, false), 'ok');
  await assert.rejects(db!.raw(`UPDATE kyc_submissions SET status = 'approved' WHERE id = $1 RETURNING id`, [sub.id]), /cannot change/, 'database refuses to flip a decision');
  await assert.rejects(db!.raw(`UPDATE kyc_submissions SET user_id = $2 WHERE id = $1 RETURNING id`, [sub.id, (await actorFor()).user.id]), /cannot be moved/);
  await assert.rejects(db!.raw(`DELETE FROM kyc_submissions WHERE id = $1 RETURNING id`, [sub.id]), /append-only/);
  await assert.rejects(db!.raw(`UPDATE kyc_events SET kind = 'x.y.z' WHERE user_id = $1 RETURNING id`, [a.user.id]), /append-only/);
});

test('document links: owner only, 5 minutes, tamper-proof; files come back exactly', { skip: skip() }, async () => {
  const a = await actorFor(); const b = await actorFor();
  const bytes = png();
  const up = await kyc.upload(a.user.id, { side: 'page', bytes });
  assert.ok(up.ok);
  if (!up.ok) return;
  assert.equal(await kyc.fileLink(b.user.id, up.document.id), null, 'cannot even make a link to someone else\'s file');
  const link = (await kyc.fileLink(a.user.id, up.document.id))!;
  const opened = await kyc.openFile(a.user.id, link);
  assert.deepEqual(opened?.bytes, bytes);
  assert.equal(opened?.mime, 'image/png');
  assert.equal(await kyc.openFile(b.user.id, link), null, 'attack: another signed-in user with a stolen link');
  assert.equal(await kyc.openFile(a.user.id, link.slice(0, -3) + 'abc'), null);
  assert.equal(await kyc.openFile(a.user.id, '../../etc/passwd'), null);
  await assert.rejects(db!.raw(`UPDATE kyc_documents SET sha256 = repeat('0', 64) WHERE id = $1 RETURNING id`, [up.document.id]), /fixed/);
  const saved = nowMs; nowMs += 6 * 60_000;
  try { assert.equal(await kyc.openFile(a.user.id, link), null, 'expired'); } finally { nowMs = saved; }
});

test('AML: when the sanctions list cannot be read, the customer is not passed silently (review case)', { skip: skip() }, async () => {
  const down = new KycService({ repo: kycRepo, cipher, blobs, scanner: new SignatureScanner(), links: new LinkSigner(randomBytes(32).toString('hex')), vendor,
    screener: { screen: async () => { throw new Error('sanctions list not available'); } },
    sms: { send: async () => undefined }, pepper: randomBytes(32).toString('hex'), now: () => nowMs });
  const s = await actorFor();
  await phone(s);
  assert.ok((await down.saveProfile(s.user.id, PROFILE)).ok, 'the profile is saved');
  assert.deepEqual(await cases(s), ['screening_unavailable:review']);
});

test('AML: sanctions hit blocks money; PEP and high-risk country raise review cases', { skip: skip() }, async () => {
  const s = await actorFor();
  await basic(s, { ...PROFILE, firstName: 'Zorvan', lastName: 'Mektaliss', dateOfBirth: '1961-05-05' });
  assert.deepEqual(await cases(s), ['sanctions_hit:block']);
  assert.equal(code(await deposit(s, '100')), 'kyc_review', 'nothing moves until staff close the case');
  assert.equal((await kyc.allowance(s.user.id)).tradingPaused, true);
  assert.equal(Number((await db!.raw(`SELECT count(*) AS n FROM screening_results WHERE user_id = $1 AND entry_id = 'DS-001'`, [s.user.id]))[0]!.n), 1);

  const p = await actorFor();
  await full(p, { ...PROFILE, firstName: 'Marisol', lastName: 'Quentaville', dateOfBirth: '1970-01-01', residence: 'IR' });
  assert.deepEqual(await cases(p), ['high_risk_country:review', 'pep_hit:review']);
  assert.ok((await deposit(p, '100')).ok, 'review cases do not block');
  await kyc.saveProfile(p.user.id, { ...PROFILE, firstName: 'Marisol', lastName: 'Quentaville', dateOfBirth: '1970-01-01', residence: 'IR' });
  assert.deepEqual(await cases(p), ['high_risk_country:review', 'pep_hit:review'], 'saving again does not flood staff with duplicates');
  const c = (await kyc.openCases(p.user.id))[0]!;
  assert.ok(await kycRepo.closeCase(c.id, (await actorFor()).user.id, 'Checked: different person'));
  await assert.rejects(db!.raw(`UPDATE aml_cases SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = $1 RETURNING id`, [c.id]), /closed aml case/);
});

test('AML: large deposit, structuring and rapid in-and-out raise cases; risky withdrawals need two staff', { skip: skip() }, async () => {
  const big = await actorFor();
  await full(big);
  assert.ok((await deposit(big, '12000')).ok);
  assert.deepEqual(await cases(big), ['large_deposit:review']);

  const st = await actorFor();
  await full(st);
  for (let i = 0; i < 3; i++) assert.ok((await deposit(st, '3200')).ok);
  assert.deepEqual(await cases(st), ['structuring:review'], 'three deposits just under the line in 24 hours');

  const r = await actorFor();
  await full(r);
  assert.ok((await deposit(r, '2000', 'demo_bank')).ok);
  const w = await wallet(r);
  const wd = await money.requestWithdrawal(r, { accountId: w.id, amount: '1900', route: 'Test bank •••• 0001', idempotencyKey: key() });
  assert.ok(wd.ok, show(wd));
  if (wd.ok) { assert.equal(wd.withdrawal.status, 'requested'); assert.equal(wd.withdrawal.approvalsNeeded, 1, 'held for an admin\'s approval'); }
  assert.deepEqual(await cases(r), ['rapid_withdrawal:review']);
  const small = await money.requestWithdrawal(r, { accountId: w.id, amount: '20', route: 'Test bank •••• 0001', idempotencyKey: key() });
  assert.ok(small.ok && small.withdrawal.approvalsNeeded === 1, 'still risky while most of the money leaves at once');
});

test('AML: the same document or phone on two accounts is caught (document reuse blocks)', { skip: skip() }, async () => {
  const a = await actorFor(); const b = await actorFor();
  const passport = jpeg();
  assert.ok((await kyc.upload(a.user.id, { side: 'page', bytes: passport })).ok);
  assert.deepEqual(await cases(a), []);
  assert.ok((await kyc.upload(b.user.id, { side: 'page', bytes: passport })).ok);
  assert.deepEqual(await cases(b), ['document_reuse:block']);
  const shared = newPhone();
  await phone(a, shared); await phone(b, shared);
  assert.deepEqual(await cases(b), ['document_reuse:block', 'phone_reuse:review'], 'same phone number verified on a second account');
  assert.ok((await kyc.saveProfile(b.user.id, PROFILE)).ok);
  assert.equal(code(await deposit(b, '50')), 'kyc_review');
});

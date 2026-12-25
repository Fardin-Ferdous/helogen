/**
 * Back office on a real PostgreSQL database with the real MoneyService.
 * Main claim (Phase 6 gate, owner's rule of 2026-12-13): ONLY AN ADMIN can release a sensitive change. Finance, compliance
 * and support ask and wait for an admin; an admin acts at once. Not through the app, not with direct SQL.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { testDb, newUser, pool, type TestDb } from '../../money/test/db.ts';
import { authenticator, RP } from '../../identity/test/fake-authenticator.ts';
import { hashPassword, RateLimiter, MemoryStore } from '@helogen/identity';
import { StaffRepo, type Staff } from '../src/repo.ts';
import { StaffService, can } from '../src/service.ts';
import type { Role } from '../src/config.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

let nowMs = Date.now();
let staffSvc: StaffService, repo: StaffRepo, money: MoneyService, ledger: LedgerRepo, psp: DemoPsp;
const ctx = { ip: '10.0.0.1', ua: 'test' };
if (db) {
  ledger = new LedgerRepo(db.query);
  psp = new DemoPsp(randomBytes(32).toString('hex'));
  money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: () => false, flag: () => false }, approvalLimitMinor: { USD: 100_000n } });
  repo = new StaffRepo(db.query);
  staffSvc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs,
    money: { approveWithdrawal: (s, id) => money.approveWithdrawal(s, id), rejectWithdrawal: (s, id, r) => money.rejectWithdrawal(s, id, r), adjust: (a) => ledger.adjust(a) } });
}
const key = () => randomBytes(16).toString('hex');
const code = (r: unknown) => (r as { code?: string }).code;
const email = () => `s${randomBytes(5).toString('hex')}@helogen.test`;

/** A staff member signed in through the real enrolment + passkey path. */
async function member(roles: Role[]) {
  const created = await staffSvc.createFromCli({ email: email(), name: 'Test Staff', roles });
  assert.ok(typeof created === 'object');
  if (typeof created !== 'object') throw new Error();
  const auth = authenticator();
  const opt = await staffSvc.enrollOptions(created.enrollToken);
  assert.ok(opt.ok);
  if (!opt.ok) throw new Error();
  assert.ok((await staffSvc.enrollVerify(created.enrollToken, opt.challengeId, auth.create(opt.challenge))).ok);
  const lo = await staffSvc.loginOptions();
  const s = await staffSvc.loginVerify(lo.challengeId, { credentialId: auth.credId.toString('base64url'), ...auth.get(lo.challenge) }, ctx);
  assert.ok(s.ok);
  if (!s.ok) throw new Error();
  return { ...s.staff, token: s.token, auth } as Staff & { token: string; auth: ReturnType<typeof authenticator> };
}
async function customerWith(amount: string) {
  const a: MoneyActor = { user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const r = await money.startDeposit(a, { accountId: w.id, amount, method: 'demo_bank', idempotencyKey: key() });
  assert.ok(r.ok);
  if (!r.ok) throw new Error();
  const hook = psp.finishPayment(r.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  return { actor: a, wallet: w.id };
}
const balance = async (accountId: string) => BigInt(String((await db!.raw(`SELECT balance FROM ledger_balances WHERE account_id = $1`, [accountId]))[0]!.balance));

test('enrolment: hardware keys only, one-time link, no account takeover', { skip: skip() }, async () => {
  const c = await staffSvc.createFromCli({ email: email(), name: 'New Person', roles: ['finance'] });
  assert.ok(typeof c === 'object'); if (typeof c !== 'object') return;
  const synced = authenticator();
  let o = await staffSvc.enrollOptions(c.enrollToken); assert.ok(o.ok); if (!o.ok) return;
  assert.equal(o.authenticatorSelection.authenticatorAttachment, 'cross-platform');
  assert.equal(code(await staffSvc.enrollVerify(c.enrollToken, o.challengeId, synced.create(o.challenge, { flags: 0x4d }))), 'hardware', 'a synced (cloud) passkey is refused');
  o = await staffSvc.enrollOptions(c.enrollToken); if (!o.ok) return;
  assert.equal(code(await staffSvc.enrollVerify(c.enrollToken, o.challengeId, authenticator().create(o.challenge, { origin: 'https://evil.test' }))), 'passkey', 'phishing site');
  const hw = authenticator();
  const o1 = await staffSvc.enrollOptions(c.enrollToken); const o2 = await staffSvc.enrollOptions(c.enrollToken);
  if (!o1.ok || !o2.ok) return;
  const both = await Promise.all([staffSvc.enrollVerify(c.enrollToken, o1.challengeId, hw.create(o1.challenge)), staffSvc.enrollVerify(c.enrollToken, o2.challengeId, authenticator().create(o2.challenge))]);
  assert.equal(both.filter((r) => r.ok).length, 1, 'the link works once, even when racing');
  assert.equal(code(await staffSvc.enrollOptions(c.enrollToken)), 'link');
  const admin = await member(['admin']);
  assert.equal(code(await staffSvc.enrollLink(admin, c.staff.id)), 'not_found', 'attack: admin adds their own key to an active colleague');
  const allow = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: false, allowedAaguids: ['11111111-1111-1111-1111-111111111111'], money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' } });
  const c2 = await allow.createFromCli({ email: email(), name: 'Other', roles: ['support'] }); if (typeof c2 !== 'object') return;
  const o3 = await allow.enrollOptions(c2.enrollToken); if (!o3.ok) return;
  assert.equal(o3.attestation, 'direct');
  assert.equal(code(await allow.enrollVerify(c2.enrollToken, o3.challengeId, authenticator().create(o3.challenge))), 'model', 'key model not on the allow-list');
});

test('sign-in: passkey only; replayed challenge, cloned key, disabled staff and idle sessions fail', { skip: skip() }, async () => {
  const s = await member(['support']);
  assert.ok(await staffSvc.session(s.token));
  const lo = await staffSvc.loginOptions();
  const assertion = { credentialId: s.auth.credId.toString('base64url'), ...s.auth.get(lo.challenge) };
  assert.ok((await staffSvc.loginVerify(lo.challengeId, assertion, ctx)).ok);
  assert.equal(code(await staffSvc.loginVerify(lo.challengeId, assertion, ctx)), 'passkey', 'challenge used twice');
  const lo2 = await staffSvc.loginOptions();
  assert.equal(code(await staffSvc.loginVerify(lo2.challengeId, { credentialId: s.auth.credId.toString('base64url'), ...s.auth.get(lo2.challenge, { counterStep: 0 }) }, ctx)), 'passkey', 'counter went backwards: cloned key');
  const lo3 = await staffSvc.loginOptions();
  assert.equal(code(await staffSvc.loginVerify(lo3.challengeId, { credentialId: 'A'.repeat(43), ...s.auth.get(lo3.challenge) }, ctx)), 'passkey');
  await db!.raw(`UPDATE staff_sessions SET idle_expires_at = now() - interval '1 second' WHERE staff_id = $1 RETURNING id`, [s.id]);
  assert.equal(await staffSvc.session(s.token), null, '15 minutes idle');
  const t = await member(['support']);
  await repo.setStatus(t.id, 'disabled');
  assert.equal(await staffSvc.session(t.token), null, 'disabled staff are signed out everywhere');
  const off = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: false, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' } });
  assert.equal(await off.devLoginLink(s.email), null, 'no development sign-in links when switched off (production)');
});

test('sessions: a busy page does not rewrite the session row; the idle timer still slides and still ends', { skip: skip() }, async () => {
  const s = await member(['support']);
  const row = async () => (await db!.raw(`SELECT last_seen_at, idle_expires_at FROM staff_sessions WHERE staff_id = $1 AND revoked_at IS NULL`, [s.id]))[0]!;
  const before = await row();
  const burst = await Promise.all(Array.from({ length: 8 }, () => staffSvc.session(s.token)));
  assert.ok(burst.every((x) => x?.staff.id === s.id), 'every request at once is signed in (no write collisions)');
  assert.deepEqual(await row(), before, 'nothing written within 30 seconds');
  await db!.raw(`UPDATE staff_sessions SET last_seen_at = now() - interval '31 seconds', idle_expires_at = now() + interval '1 minute' WHERE staff_id = $1 RETURNING id`, [s.id]);
  assert.ok((await Promise.all(Array.from({ length: 8 }, () => staffSvc.session(s.token)))).every((x) => x?.staff.id === s.id));
  const after = await row();
  const ahead = new Date(String(after.idle_expires_at)).getTime() - Date.now();
  assert.ok(ahead > 14 * 60_000 && ahead <= 15 * 60_000 + 5_000, 'slid to 15 minutes from now');
  await db!.raw(`UPDATE staff_sessions SET idle_expires_at = now() - interval '1 second' WHERE staff_id = $1 RETURNING id`, [s.id]);
  assert.equal(await staffSvc.session(s.token), null, 'an idle session ends even though the last write was recent');
});

test('roles: least privilege', { skip: skip() }, async () => {
  const sup = { roles: ['support'] as Role[], status: 'active' as const };
  assert.equal(can(sup, 'customers.view'), true);
  assert.equal(can(sup, 'customers.personal'), false);
  for (const r of ['support', 'compliance', 'finance'] as Role[]) assert.equal(can({ roles: [r], status: 'active' }, 'customers.browse'), false, `${r} searches exactly; no browsing`);
  assert.equal(can({ roles: ['admin'], status: 'active' }, 'customers.browse'), true);
  assert.equal(can(sup, 'withdrawals.approve'), false);
  assert.equal(can({ roles: ['finance'], status: 'active' }, 'kyc.documents'), false);
  assert.equal(can({ roles: ['admin'], status: 'active' }, 'withdrawals.approve'), true, 'admins keep full control (owner, 2026-12-13)');
  assert.equal(can({ roles: ['finance'], status: 'disabled' }, 'withdrawals.approve'), false);
  const s = await member(['support']);
  const c = await customerWith('2000');
  const w = await money.requestWithdrawal(c.actor, { accountId: c.wallet, amount: '1500', route: 'Test bank •••• 0001', idempotencyKey: key() });
  assert.ok(w.ok);
  if (!w.ok) return;
  assert.equal(code(await staffSvc.approveWithdrawal(s, w.withdrawal.id)), 'denied');
  assert.equal(code(await staffSvc.request(s, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '100' }, 'goodwill credit')), 'denied');
});

test('GATE: a large withdrawal moves only after an ADMIN approves; finance approvals alone are not enough', { skip: skip() }, async () => {
  const a = await member(['finance']); const b = await member(['finance']); const adm = await member(['admin']);
  const c = await customerWith('5000');
  const w = await money.requestWithdrawal(c.actor, { accountId: c.wallet, amount: '1500', route: 'Test bank •••• 0001', idempotencyKey: key() });
  assert.ok(w.ok && w.withdrawal.status === 'requested' && w.withdrawal.approvalsNeeded === 1);
  if (!w.ok) return;
  assert.deepEqual(await staffSvc.approveWithdrawal(a, w.withdrawal.id), { ok: true, approved: false });
  assert.deepEqual(await staffSvc.approveWithdrawal(a, w.withdrawal.id), { ok: true, approved: false }, 'same person again changes nothing');
  assert.deepEqual(await staffSvc.approveWithdrawal(b, w.withdrawal.id), { ok: true, approved: false }, 'a second finance person is not an admin');
  assert.equal((await money.getWithdrawal(c.actor, w.withdrawal.id))!.status, 'requested');
  await assert.rejects(db!.raw(`INSERT INTO withdrawal_approvals (withdrawal_id, approver_id) VALUES ($1, $2) RETURNING withdrawal_id`, [w.withdrawal.id, c.actor.user.id]), /foreign key|withdrawal_approvals_staff/, 'attack: a made-up approver id straight into the database');
  await assert.rejects(db!.raw(`UPDATE withdrawals SET status = 'approved' WHERE id = $1 RETURNING id`, [w.withdrawal.id]), /admin's approval/, 'attack: release it in the database without an admin');
  assert.deepEqual(await staffSvc.approveWithdrawal(adm, w.withdrawal.id), { ok: true, approved: true });
  assert.equal((await money.getWithdrawal(c.actor, w.withdrawal.id))!.status, 'sent', 'paid out only after the admin');
  // An admin alone is enough (no second person).
  const w2 = await money.requestWithdrawal(c.actor, { accountId: c.wallet, amount: '1200', route: 'Test bank •••• 0001', idempotencyKey: key() });
  assert.ok(w2.ok); if (!w2.ok) return;
  assert.deepEqual(await staffSvc.approveWithdrawal(adm, w2.withdrawal.id), { ok: true, approved: true }, 'one admin approval pays it out');
});

test('GATE: balance adjustment by finance waits for an admin; SQL shortcuts are refused; the admin executes it once', { skip: skip() }, async () => {
  const a = await member(['finance']); const b = await member(['finance']); const sup = await member(['support']); const adm = await member(['admin']);
  const c = await customerWith('100');
  const r = await staffSvc.request(a, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '2500' }, 'Refund of a double fee');
  assert.ok(r.ok && r.status === 'pending', 'finance asks; nothing happens yet'); if (!r.ok) return;
  assert.equal(code(await staffSvc.vote(a, r.id, 'approve')), 'denied', 'the asker cannot approve');
  assert.equal(code(await staffSvc.vote(b, r.id, 'approve')), 'denied', 'another finance person cannot approve either');
  assert.equal(code(await staffSvc.vote(sup, r.id, 'approve')), 'denied', 'support cannot approve money');
  await assert.rejects(db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve') RETURNING staff_id`, [r.id, a.id]), /only an active admin/, 'attack: self-vote straight into the database');
  await assert.rejects(db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve') RETURNING staff_id`, [r.id, b.id]), /only an active admin/, 'attack: a finance colleague votes in the database');
  await assert.rejects(db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1 RETURNING id`, [r.id]), /approval from an admin/, 'attack: mark it executed without an admin');
  await assert.rejects(db!.raw(
    `WITH e AS (INSERT INTO journal_entries (idempotency_key, kind, currency) VALUES ('adj:' || $1, 'adjustment', 'USD') RETURNING id) SELECT id FROM e`, [r.id]), /two-person approval/, 'attack: write the ledger entry directly');
  await assert.rejects(db!.raw(`UPDATE approval_requests SET payload = jsonb_set(payload, '{amountMinor}', '"999999"') WHERE id = $1 RETURNING id`, [r.id]), /fixed fields/, 'attack: change the amount after asking');
  assert.equal(await balance(c.wallet), 10_000n, 'nothing moved yet');
  const both = await Promise.all([staffSvc.vote(adm, r.id, 'approve'), staffSvc.vote(adm, r.id, 'approve')]);
  assert.equal(both.filter((x) => x.ok).length, 1, 'double click = one execution');
  assert.equal(await balance(c.wallet), 12_500n);
  assert.equal(await ledger.adjust({ requestId: r.id, userId: c.actor.user.id, accountId: c.wallet, amountMinor: 2500n }), 'done', 'running the effect again does nothing');
  assert.equal(await balance(c.wallet), 12_500n);
  const neg = await staffSvc.request(a, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '-999999' }, 'Reverse a bonus');
  assert.ok(neg.ok); if (!neg.ok) return;
  const out = await staffSvc.vote(adm, neg.id, 'approve');
  assert.ok(out.ok && 'result' in out && (out.result as { adjustment: string }).adjustment === 'insufficient', 'cannot push a customer below zero');
  assert.equal(code(await staffSvc.request(a, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '100000001' }, 'Huge one')), 'too_big');
  // The admin does it directly: in effect at once, recorded as asked and approved by the admin.
  const direct = await staffSvc.request(adm, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '500' }, 'Goodwill credit');
  assert.ok(direct.ok && direct.status === 'executed', 'an admin needs no second approval');
  assert.equal(await balance(c.wallet), 13_000n);
  assert.equal(code(await staffSvc.request(adm, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '100000001' }, 'Huge one')), 'too_big', 'the admin keeps the same limits');
  assert.equal((await ledger.reconcile()).problems.length, 0, 'ledger still balances');
});

test('GATE: switches, data exports and access changes: others wait for an admin; an admin acts at once', { skip: skip() }, async () => {
  const adm1 = await member(['admin']); const adm2 = await member(['admin']); const fin = await member(['finance']); const comp = await member(['compliance']); const comp2 = await member(['compliance']);
  // Switch: finance asks, an admin approves
  const sw = await staffSvc.request(fin, 'kill_switch', { key: 'pause_withdrawals', engage: true }, 'Suspicious payout pattern');
  assert.ok(sw.ok && sw.status === 'pending'); if (!sw.ok) return;
  assert.equal(code(await staffSvc.vote(fin, sw.id, 'approve')), 'denied');
  await assert.rejects(db!.raw(`UPDATE kill_switches SET engaged = true, engaged_until = now() + interval '1 hour' WHERE key = 'pause_withdrawals' RETURNING key`, []), /two-person/, 'attack: flip the switch in the database');
  assert.ok((await staffSvc.vote(adm1, sw.id, 'approve')).ok);
  assert.equal((await staffSvc.switches()).find((s) => s.key === 'pause_withdrawals')!.engaged, true);
  // The admin turns it off directly
  const rel = await staffSvc.request(adm2, 'kill_switch', { key: 'pause_withdrawals', engage: false }, 'All clear after review');
  assert.ok(rel.ok && rel.status === 'executed');
  assert.equal((await staffSvc.switches()).find((s) => s.key === 'pause_withdrawals')!.engaged, false);
  // Export: compliance asks, another compliance person cannot approve, an admin can
  const c = await customerWith('50');
  const ex = await staffSvc.request(comp, 'data_export', { customerId: c.actor.user.id }, 'Customer asked for their data');
  assert.ok(ex.ok && ex.status === 'pending'); if (!ex.ok) return;
  assert.equal(code(await staffSvc.vote(comp2, ex.id, 'approve')), 'denied', 'compliance cannot approve compliance');
  const done = await staffSvc.vote(adm1, ex.id, 'approve');
  assert.ok(done.ok && 'result' in done);
  const exportId = String((done as unknown as { result: { export: string } }).result.export);
  assert.equal(await staffSvc.takeExport(comp2, exportId), null, 'only the person who asked can download it');
  assert.equal(await staffSvc.takeExport(comp, exportId), c.actor.user.id);
  assert.equal(await staffSvc.takeExport(comp, exportId), null, 'once');
  // Access: only admins, at once; never your own
  assert.equal(code(await staffSvc.request(adm1, 'role_change', { action: 'roles', staffId: adm1.id, roles: ['admin', 'finance'] }, 'I need finance too')), 'self', 'no self-change');
  assert.equal(code(await staffSvc.request(fin, 'role_change', { action: 'roles', staffId: fin.id, roles: ['admin'] }, 'Make me admin')), 'denied', 'finance cannot ask for access changes');
  const up = await staffSvc.request(adm1, 'role_change', { action: 'roles', staffId: fin.id, roles: ['finance', 'compliance'] }, 'Covering compliance this week');
  assert.ok(up.ok && up.status === 'executed', 'the admin changes access directly');
  assert.deepEqual((await repo.byId(fin.id))!.roles.sort(), ['compliance', 'finance']);
  assert.equal(await staffSvc.session(fin.token), null, 'new access needs a fresh sign-in');
  const inv = await staffSvc.request(adm1, 'role_change', { action: 'invite', email: 'new.hire@helogen.test', name: 'New Hire', roles: ['support'] }, 'New support agent');
  assert.ok(inv.ok && inv.status === 'executed');
  const hire = await repo.byEmail('new.hire@helogen.test');
  assert.equal(hire?.status, 'invited');
  assert.ok((await staffSvc.enrollLink(adm1, hire!.id)).ok);
  // Rejected and expired requests stay closed
  const rj = await staffSvc.request(comp, 'data_export', { customerId: c.actor.user.id }, 'Another export');
  if (!rj.ok) return;
  assert.ok((await staffSvc.vote(adm1, rj.id, 'reject')).ok);
  assert.equal(code(await staffSvc.vote(adm2, rj.id, 'approve')), 'closed');
  await assert.rejects(db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1 RETURNING id`, [rj.id]), /closed/);
  const old = await staffSvc.request(comp, 'data_export', { customerId: c.actor.user.id }, 'Old request');
  if (!old.ok) return;
  const saved = nowMs; nowMs += 25 * 3_600_000;
  try { assert.equal(code(await staffSvc.vote(adm1, old.id, 'approve')), 'closed', 'expired after 24 hours'); } finally { nowMs = saved; }
});

test('GATE: a disabled admin\'s approval does not count, even in the database', { skip: skip() }, async () => {
  const a = await member(['finance']); const adm = await member(['admin']);
  const c = await customerWith('10');
  const r = await staffSvc.request(a, 'balance_adjustment', { customerId: c.actor.user.id, accountId: c.wallet, amountMinor: '100' }, 'Fee refund');
  if (!r.ok) return;
  await db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve') RETURNING staff_id`, [r.id, adm.id]);
  await repo.setStatus(adm.id, 'disabled');
  await assert.rejects(db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1 RETURNING id`, [r.id]), /approval from an admin/);
  assert.equal(code(await staffSvc.vote(adm, r.id, 'approve')), 'denied', 'a disabled admin cannot vote');
  assert.equal(await balance(c.wallet), 1_000n);
});

test('audit log: every action is recorded; the chain proves nothing was changed or removed', { skip: skip() }, async () => {
  await member(['support']);
  const v = await staffSvc.verifyAudit();
  assert.ok(v.rows > 10);
  assert.equal(v.brokenAt, null);
  await assert.rejects(db!.raw(`UPDATE audit_log SET action = 'x.y.z' WHERE id = (SELECT min(id) FROM audit_log) RETURNING id`, []), /append-only/);
  await assert.rejects(db!.raw(`DELETE FROM audit_log WHERE id = (SELECT max(id) FROM audit_log) RETURNING id`, []), /append-only/);
  // A database owner who switches the guard off and edits history is still caught by the chain.
  const victim = Number((await db!.raw(`SELECT id FROM audit_log ORDER BY id LIMIT 1 OFFSET 3`, []))[0]!.id);
  await db!.raw(`ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only`, []).catch(() => null);
  const edited = await db!.raw(`UPDATE audit_log SET target = 'someone-else' WHERE id = $1 RETURNING id`, [victim]).then(() => true).catch(() => false);
  await db!.raw(`ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only`, []).catch(() => null);
  if (edited) assert.equal((await staffSvc.verifyAudit()).brokenAt, victim, 'tampering found at the exact row');
  // Many writers at once still make one straight chain (separate database, so the edit above does not matter).
  const fresh = (await testDb())!;
  const r2 = new StaffRepo(fresh.query);
  await pool(Array.from({ length: 40 }, (_, i) => () => r2.audit(null, 'test.parallel', String(i))), 20);
  assert.deepEqual(await r2.verifyAudit().then((x) => ({ rows: x.rows, broken: x.brokenAt })), { rows: 40, broken: null });
  await fresh.close();
});

test('password sign-in (development): right password signs in; wrong ones, unknown and disabled staff refused alike; 5 tries then wait; off in production', { skip: skip() }, async () => {
  const money = { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' as const };
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, passwordLogin: true, limiter: new RateLimiter(new MemoryStore()), money });
  const created = await svc.createFromCli({ email: email(), name: 'Pw Staff', roles: ['admin'] });
  assert.ok(typeof created === 'object');
  const s = created.staff;
  assert.equal(code(await svc.passwordLogin(s.email, 'anything', ctx)), 'login', 'no password set: refused');
  await repo.setPasswordHash(s.id, await hashPassword('correct horse test'));
  const ok = await svc.passwordLogin(` ${s.email.toUpperCase()} `, 'correct horse test', ctx);
  assert.ok(ok.ok && ok.staff.id === s.id && (await svc.session(ok.token))?.staff.id === s.id);
  const wrong = await svc.passwordLogin(s.email, 'wrong', ctx);
  const unknown = await svc.passwordLogin('nobody@helogen.test', 'wrong', ctx);
  assert.deepEqual([code(wrong), (wrong as { message: string }).message], [code(unknown), (unknown as { message: string }).message], 'same answer: email existence not revealed');
  for (const bad of [null, 123, '', { a: 1 }]) assert.equal(code(await svc.passwordLogin(s.email, bad, ctx)), 'login');
  for (let i = 0; i < 4; i++) await svc.passwordLogin(s.email, 'wrong', ctx);
  assert.equal(code(await svc.passwordLogin(s.email, 'correct horse test', ctx)), 'slow', 'locked after 5 wrong tries, even with the right password');
  const fails = await db!.raw(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'staff.login_failed' AND target = $1`, [s.id]);
  assert.ok(Number(fails[0]!.n) >= 5, 'failures are audited');
  const fresh = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, passwordLogin: true, limiter: new RateLimiter(new MemoryStore()), money });
  await repo.setStatus(s.id, 'disabled');
  assert.equal(code(await fresh.passwordLogin(s.email, 'correct horse test', ctx)), 'login', 'disabled staff cannot sign in');
  await repo.setStatus(s.id, 'active');
  const prod = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: false, money });
  assert.equal(code(await prod.passwordLogin(s.email, 'correct horse test', ctx)), 'off', 'production: security key only');
  await assert.rejects(db!.raw(`UPDATE staff_users SET password_hash = 'plain text' WHERE id = $1 RETURNING id`, [s.id]), /check/, 'only scrypt hashes can be stored');
});

test('GATE: payment settings (deposit address, bank providers): finance waits for an admin, an admin acts at once; bad input refused', { skip: skip() }, async () => {
  const { PaymentSettingsRepo, cleanAddress, cleanProvider, newProviderCode } = await import('@helogen/money');
  const settings = new PaymentSettingsRepo(db!.query);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    payments: {
      cleanAddress,
      cleanProvider: (raw) => { const c = cleanProvider(raw); return typeof c === 'string' ? c : { ...c, minMinor: c.minMinor.toString(), maxMinor: c.maxMinor.toString() }; },
      newCode: newProviderCode,
      providerExists: async (c) => !!(await settings.provider(c)),
      setDepositAddress: (a, id) => settings.setDepositAddress(a, id),
      saveProvider: async (c, p, id) => { const x = cleanProvider(p); if (typeof x === 'string') throw new Error(x); await settings.saveProvider(c, x, id); },
      setProviderEnabled: (c, e, id) => settings.setProviderEnabled(c, e, id),
    } });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']); const comp = await member(['compliance']);
  assert.ok(can(adm, 'payments.settings') && can(fin, 'payments.settings') && !can(sup, 'payments.settings') && !can(comp, 'payments.settings'));
  assert.ok(can(fin, 'deposits.review') && can(adm, 'deposits.review') && !can(sup, 'deposits.view'));
  // Address: junk refused with a message; support cannot ask; the requester cannot approve.
  for (const bad of ['0x123', '0x' + '0'.repeat(40), 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', '<script>']) {
    const r = await svc.request(adm, 'payment_settings', { action: 'set_address', address: bad }, 'Company wallet');
    assert.equal(code(r), 'invalid', bad);
  }
  assert.equal(code(await svc.request(sup, 'payment_settings', { action: 'set_address', address: '0x' + 'ab'.repeat(20) }, 'Company wallet')), 'denied');
  assert.equal(code(await svc.request(adm, 'payment_settings', { action: 'drop_tables' }, 'Something else')), 'invalid');
  const addr = '0x' + 'AB'.repeat(20);
  const r = await svc.request(fin, 'payment_settings', { action: 'set_address', address: addr }, 'Company wallet');
  assert.ok(r.ok && r.status === 'pending'); if (!r.ok) return;
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied', 'finance cannot approve its own change');
  assert.equal(code(await svc.vote(comp, r.id, 'approve')), 'denied');
  assert.equal(await settings.depositAddress(), null, 'nothing changes before an admin approves');
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.equal((await settings.depositAddress())!.address, addr.toLowerCase());
  const addr2 = '0x' + 'CD'.repeat(20);
  const r2 = await svc.request(adm, 'payment_settings', { action: 'set_address', address: addr2 }, 'New company wallet');
  assert.ok(r2.ok && r2.status === 'executed', 'an admin changes it directly');
  assert.equal((await settings.depositAddress())!.address, addr2.toLowerCase());
  // Provider: add, then switch off, finance asks, an admin approves.
  const form = { kind: 'bank', name: 'City Bank', currencies: ['USD'], minMinor: '1000', maxMinor: '500000', processingTime: 'Within 2 hours', details: { accountName: 'Helogen Ltd', accountNumber: '1234 5678', bankName: 'City Bank PLC' } };
  assert.equal(code(await svc.request(fin, 'payment_settings', { action: 'add_provider', ...form, details: { ...form.details, accountNumber: '1' } }, 'New bank route')), 'invalid');
  assert.equal(code(await svc.request(fin, 'payment_settings', { action: 'edit_provider', code: 'mn_doesnotexist', ...form }, 'Edit a bank')), 'invalid', 'cannot edit a provider that does not exist');
  const add = await svc.request(fin, 'payment_settings', { action: 'add_provider', code: 'mn_mychosen1', ...form }, 'New bank route');
  assert.ok(add.ok); if (!add.ok) return;
  const done = await svc.vote(adm, add.id, 'approve');
  assert.ok(done.ok);
  const list = await settings.providers();
  assert.equal(list.length, 1);
  assert.notEqual(list[0]!.code, 'mn_mychosen1', 'the code is made by the server, not taken from the form');
  const off = await svc.request(adm, 'payment_settings', { action: 'disable_provider', code: list[0]!.code }, 'Bank account closed');
  assert.ok(off.ok && off.status === 'executed'); if (!off.ok) return;
  assert.equal((await settings.provider(list[0]!.code))!.enabled, false);
  // A finished request cannot be carried out again.
  assert.equal(code(await svc.retry(adm, add.id)), 'not_found');
});

test('GATE (Step 1): account types: finance waits for an admin; the database refuses anything else', { skip: skip() }, async () => {
  const { AccountTypeCatalog, accountTypesSection } = await import('@helogen/accounts');
  const { settingsOps } = await import('../src/service.ts');
  const catalog = new AccountTypeCatalog(db!.query, 0);
  const auditStart = Number((await db!.raw(`SELECT coalesce(max(id), 0) AS m FROM audit_log`, []))[0]!.m);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ account_types: accountTypesSection(catalog) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']); const comp = await member(['compliance']);
  assert.ok(can(adm, 'pricing.edit') && can(fin, 'pricing.edit') && !can(sup, 'pricing.edit') && !can(comp, 'pricing.edit'));
  await catalog.refresh();
  const raw = catalog.find('raw')!;
  assert.equal(raw.spreadPercent, 15, 'seeded from the old code values');
  const input = {
    id: 'raw', name: raw.name, summary: raw.summary, bestFor: raw.bestFor, group: raw.group, spreadFromPips: raw.spreadFromPips, spreadPercent: '20',
    commission: '4.00', minDeposit: '200.00', maxLeverage: '2000', leverageOptions: raw.leverageOptions.join(','), marginCallPercent: '30', stopOutPercent: '0',
    platforms: [...raw.platforms], currencies: raw.currencies.join(','), kinds: ['real', 'demo'], enabled: true, sortOrder: '40',
  };
  // Who may ask, and what is refused.
  assert.equal(code(await svc.request(sup, 'trading_settings', { section: 'account_types', input }, 'Raise raw commission')), 'denied');
  assert.equal(code(await svc.request(comp, 'trading_settings', { section: 'account_types', input }, 'Raise raw commission')), 'denied');
  assert.equal(code(await svc.request(adm, 'trading_settings', { section: 'account_types', input: { ...input, stopOutPercent: '50' } }, 'Bad stop out')), 'invalid');
  assert.equal(code(await svc.request(adm, 'trading_settings', { section: 'no_such_section', input }, 'Unknown section')), 'invalid');
  assert.equal(code(await svc.request(adm, 'trading_settings', { section: 'account_types', input: 'x' }, 'Not an object')), 'invalid');
  assert.equal(code(await svc.request(adm, 'trading_settings', { section: 'account_types', input }, 'no')), 'reason');
  // A request may not carry its own rows: they are rebuilt from the form on the server.
  const r = await svc.request(fin, 'trading_settings', { section: 'account_types', input, rows: [{ id: 'raw', spread_percent: 0 }] }, 'Raise raw commission');
  assert.ok(r.ok && r.status === 'pending'); if (!r.ok) return;
  const req = await repo.request(r.id);
  assert.equal((req!.payload.rows as { spread_percent: number }[])[0]!.spread_percent, 20);
  assert.match(String(req!.payload.summary), /commission per lot \(minor units\) 350 → 400/);
  // Nothing changes before an admin approves; the requester (finance) cannot approve.
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal(code(await svc.vote(comp, r.id, 'approve')), 'denied');
  await catalog.refresh();
  assert.equal(catalog.find('raw')!.commissionPerLotCents, 350);
  // Direct SQL cannot change a type: not without a request, not with a pending one, not with different values.
  await assert.rejects(db!.raw(`UPDATE account_types SET spread_percent = 0 WHERE id = 'raw'`, []), /two-person/);
  await assert.rejects(db!.raw(`UPDATE account_types SET commission_per_lot_minor = 400, spread_percent = 20, request_id = $1 WHERE id = 'raw'`, [r.id]), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM account_types WHERE id = 'cent'`, []), /append-only/);
  const done = await svc.vote(adm, r.id, 'approve');
  assert.ok(done.ok && done.status === 'executed');
  assert.deepEqual((done as { result: Record<string, unknown> }).result, { section: 'account_types', accountType: 'raw' });
  await catalog.refresh();
  assert.equal(catalog.find('raw')!.commissionPerLotCents, 400);
  assert.equal(catalog.find('raw')!.spreadPercent, 20);
  // The database wrote the history; the audit log has the request, both votes and the outcome.
  const hist = await catalog.history('raw');
  assert.equal(hist.length, 1);
  assert.equal(hist[0]!.requestId, r.id);
  assert.equal((hist[0]!.old as { commission_per_lot_minor: number }).commission_per_lot_minor, 350);
  const audit = await db!.raw(`SELECT action FROM audit_log WHERE target = $1 ORDER BY id`, [r.id]);
  assert.deepEqual(audit.map((a) => a.action), ['approval.requested', 'approval.vote_refused', 'approval.vote_refused', 'approval.approve', 'approval.executed']);
  // An earlier test breaks the chain on purpose, so check the chain for every row written from this test's start on.
  const chain = await db!.raw(`WITH c AS (SELECT id, hash, prev_hash, lag(hash) OVER (ORDER BY id) AS before,
      audit_row_hash(prev_hash, id, at, actor, action, target, details) AS again FROM audit_log)
    SELECT count(*)::int AS n, count(*) FILTER (WHERE hash <> again OR prev_hash <> before)::int AS bad FROM c WHERE id > $1`, [auditStart]);
  assert.ok(chain[0]!.n as number >= 4);
  assert.equal(chain[0]!.bad, 0, 'audit chain intact for every row of this test');
  // The used request cannot be replayed (outcome written), not even with the same values.
  await assert.rejects(db!.raw(`UPDATE account_types SET spread_percent = 15, request_id = $1 WHERE id = 'raw'`, [r.id]), /two-person/);
  assert.equal(code(await svc.retry(adm, r.id)), 'not_found');
  // A row that differs from the approved one by one value is refused even during an approved request.
  const r2 = await svc.request(fin, 'trading_settings', { section: 'account_types', input: { ...input, commission: '3.50', spreadPercent: '15' } }, 'Put raw back');
  assert.ok(r2.ok); if (!r2.ok) return;
  await db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1`, [r2.id]).catch(() => undefined);
  await assert.rejects(db!.raw(`UPDATE account_types SET commission_per_lot_minor = 1, spread_percent = 15, request_id = $1 WHERE id = 'raw'`, [r2.id]), /two-person|does not match/);
});

test('GATE (Step 2): pricing groups and customer pricing need an admin approval; the trade terms follow', { skip: skip() }, async () => {
  const { PricingBook, pricingSections } = await import('@helogen/trading');
  const { settingsOps } = await import('../src/service.ts');
  const book = new PricingBook(db!.query, 0);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ ...pricingSections(book) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']);
  const customer = await newUser(db!.raw);
  // A group: support cannot ask, broken rules are refused, the requester cannot approve.
  const group = { isNew: true, code: 'vip-gold', name: 'VIP Gold', rules: '* 80 -\nEURUSD 0 2.50', enabled: true };
  assert.equal(code(await svc.request(sup, 'trading_settings', { section: 'pricing_groups', input: group }, 'New VIP group')), 'denied');
  assert.equal(code(await svc.request(adm, 'trading_settings', { section: 'pricing_groups', input: { ...group, rules: 'EURUSD 900 -' } }, 'New VIP group')), 'invalid');
  const g = await svc.request(fin, 'trading_settings', { section: 'pricing_groups', input: group }, 'New VIP group');
  assert.ok(g.ok); if (!g.ok) return;
  assert.equal(code(await svc.vote(fin, g.id, 'approve')), 'denied');
  // The customer cannot be put in a group that does not exist yet.
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'client_pricing', input: { userId: customer.id, group: 'vip-gold' } }, 'Move to VIP')), 'invalid');
  assert.ok((await svc.vote(adm, g.id, 'approve')).ok);
  assert.equal((await book.allGroups(true)).find((x) => x.code === 'vip-gold')?.rules.length, 2);
  // Customer: unknown id refused; then group + own spread, approved by an admin.
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'client_pricing', input: { userId: '00000000-0000-4000-8000-000000000000', group: 'vip-gold' } }, 'Move to VIP')), 'invalid');
  const c = await svc.request(fin, 'trading_settings', { section: 'client_pricing', input: { userId: customer.id, group: 'vip-gold', spreadPercent: '50', commission: '', note: 'Big client' } }, 'Move to VIP');
  assert.ok(c.ok); if (!c.ok) return;
  assert.deepEqual(await book.termsOf(customer.id), {}, 'nothing before an admin approves');
  assert.ok((await svc.vote(adm, c.id, 'approve')).ok);
  const terms = await book.termsOf(customer.id);
  assert.deepEqual(terms.client, { spreadPercent: 50, commissionPerLotMinor: null });
  assert.deepEqual(terms.group?.EURUSD, { spreadPercent: 0, commissionPerLotMinor: 250 });
  // Direct SQL cannot change a customer's pricing, and the change log was written by the database.
  await assert.rejects(db!.raw(`UPDATE client_pricing SET spread_percent = 0 WHERE user_id = $1`, [customer.id]), /two-person/);
  await assert.rejects(db!.raw(`UPDATE client_pricing SET spread_percent = 0, request_id = $2 WHERE user_id = $1`, [customer.id, c.id]), /two-person/);
  const hist = await db!.raw(`SELECT section, request_id FROM settings_history WHERE key IN ($1, 'vip-gold') ORDER BY id`, [customer.id]);
  assert.deepEqual(hist.map((h) => [h.section, h.request_id]), [['pricing_groups', g.id], ['client_pricing', c.id]]);
  // A switched-off group stops applying to its customers at once.
  const off = await svc.request(fin, 'trading_settings', { section: 'pricing_groups', input: { ...group, isNew: false, enabled: false } }, 'Pause VIP group');
  assert.ok(off.ok); if (!off.ok) return;
  assert.ok((await svc.vote(adm, off.id, 'approve')).ok);
  assert.equal((await book.termsOf(customer.id)).group, undefined);
});

test('GATE (Step 3): contract specs change only after an admin approves', { skip: skip() }, async () => {
  const { SpecBook, specsSection } = await import('@helogen/trading');
  const { settingsOps } = await import('../src/service.ts');
  const book = new SpecBook(db!.query, 0);
  const symbols = async () => (await db!.raw(`SELECT symbol, category FROM market_symbols`, [])).map((r) => ({ symbol: String(r.symbol), category: r.category as 'forex' }));
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ symbol_specs: specsSection(book, symbols) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const comp = await member(['compliance']);
  const input = { symbol: 'XAUUSD', contractSize: '100', minVolume: '0.01', maxVolume: '20', volumeStep: '0.01', maxLeverage: '200' };
  assert.equal(code(await svc.request(comp, 'trading_settings', { section: 'symbol_specs', input }, 'Lower gold leverage')), 'denied');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'symbol_specs', input: { ...input, symbol: 'NOPE' } }, 'Lower gold leverage')), 'invalid');
  const r = await svc.request(fin, 'trading_settings', { section: 'symbol_specs', input }, 'Lower gold leverage');
  assert.ok(r.ok); if (!r.ok) return;
  assert.match(String((await repo.request(r.id))!.payload.summary), /leverage up to 1:500 → .*1:200/);
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal((await book.all(true)).get('XAUUSD')!.maxLeverage, 500);
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.deepEqual((await book.all(true)).get('XAUUSD'), { contractSize: 100, minVolume: 1, maxVolume: 2000, volumeStep: 1, maxLeverage: 200 });
  await assert.rejects(db!.raw(`UPDATE symbol_specs SET max_leverage = 500, request_id = $1 WHERE symbol = 'XAUUSD'`, [r.id]), /two-person/);
});

test('GATE (Step 4): trading hours and holidays change only after an admin approves', { skip: skip() }, async () => {
  const { SessionBook, sessionSections } = await import('@helogen/trading');
  const { settingsOps } = await import('../src/service.ts');
  const book = new SessionBook(db!.query, 0);
  const symbols = async () => (await db!.raw(`SELECT symbol FROM market_symbols`, [])).map((r) => String(r.symbol));
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ ...sessionSections(book, symbols, () => '2026-12-08') }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']);
  const hours = { scope: 'forex', windows: 'Mon 00:00 - Fri 21:00' };
  assert.equal(code(await svc.request(sup, 'trading_settings', { section: 'market_sessions', input: hours }, 'Shorter forex week')), 'denied');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'market_sessions', input: { ...hours, windows: 'Fri 22:00 - Mon 01:00' } }, 'Shorter forex week')), 'invalid');
  const r = await svc.request(fin, 'trading_settings', { section: 'market_sessions', input: hours }, 'Shorter forex week');
  assert.ok(r.ok); if (!r.ok) return;
  assert.match(String((await repo.request(r.id))!.payload.summary), /Sun 22:00 - Fri 22:00 → Mon 00:00 - Fri 21:00/);
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal(await book.isOpen('EURUSD', new Date('2026-12-06T23:00:00Z')), true, 'unchanged before approval');
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.equal(await book.isOpen('EURUSD', new Date('2026-12-06T23:00:00Z')), false, 'Sunday night now closed');

  const xmas = { day: '2026-12-25', scope: 'all', name: 'Christmas Day' };
  const h = await svc.request(fin, 'trading_settings', { section: 'market_holidays', input: xmas }, 'Christmas');
  assert.ok(h.ok); if (!h.ok) return;
  assert.equal(await book.isOpen('BTCUSD', new Date('2026-12-25T12:00:00Z')), true);
  assert.ok((await svc.vote(adm, h.id, 'approve')).ok);
  assert.equal(await book.isOpen('BTCUSD', new Date('2026-12-25T12:00:00Z')), false, 'holiday closes even 24/7 crypto');
  assert.equal(await book.isOpen('BTCUSD', new Date('2026-12-26T00:00:00Z')), true, 'the next day opens again');
  // Removal is two-person too; a replayed request cannot be used again.
  await assert.rejects(db!.raw(`UPDATE market_holidays SET active = false, request_id = $1 WHERE key = '2026-12-25:all'`, [h.id]), /two-person/);
  const off = await svc.request(fin, 'trading_settings', { section: 'market_holidays', input: { ...xmas, active: 'false' } }, 'Remove Christmas');
  assert.ok(off.ok); if (!off.ok) return;
  assert.ok((await svc.vote(adm, off.id, 'approve')).ok);
  assert.equal(await book.isOpen('BTCUSD', new Date('2026-12-25T12:00:00Z')), true);
});

test('GATE (Step 5): swap rates and swap-free change only after an admin approves', { skip: skip() }, async () => {
  const { SwapBook, swapSections } = await import('@helogen/trading');
  const { settingsOps } = await import('../src/service.ts');
  const book = new SwapBook(db!.query, 0);
  const uid = String((await db!.raw(`INSERT INTO users (email, country, password_hash, terms_accepted_at) VALUES ($1, 'BD', 'scrypt$x', now()) RETURNING id`, [`swapfree-${Date.now()}@example.com`]))[0]!.id);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ ...swapSections(book, async () => ['EURUSD', 'BTCUSD'], async () => ['standard', 'cent', 'pro'], async (id) => id === uid) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const comp = await member(['compliance']);
  const input = { scope: 'EURUSD', long: '-2.50', short: '0.50', days: ['1', '2', '3', '4', '5'], tripleDay: '3' };
  assert.equal(code(await svc.request(comp, 'trading_settings', { section: 'symbol_swaps', input }, 'EURUSD own swap')), 'denied');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'symbol_swaps', input: { ...input, long: '-500' } }, 'EURUSD own swap')), 'invalid');
  const r = await svc.request(fin, 'trading_settings', { section: 'symbol_swaps', input }, 'EURUSD own swap');
  assert.ok(r.ok); if (!r.ok) return;
  assert.match(String((await repo.request(r.id))!.payload.summary), /Swap EURUSD: category rate → buy -2\.50%, sell 0\.50% a year, Mon to Fri, 3 nights on Wed/);
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal((await book.rateFor('EURUSD'))!.longBp, 0, 'unchanged before approval');
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.deepEqual(await book.rateFor('EURUSD'), { longBp: -250, shortBp: 50, days: '12345', tripleDay: 3 });
  assert.equal((await book.rateFor('GBPUSD'))?.longBp ?? 0, 0, 'other symbols keep the category rate');
  await assert.rejects(db!.raw(`UPDATE symbol_swaps SET long_bp = 0, request_id = $1 WHERE scope = 'EURUSD'`, [r.id]), /two-person/);

  const pro = await svc.request(fin, 'trading_settings', { section: 'swap_free', input: { kind: 'type', id: 'pro', note: 'Promo month' } }, 'Pro swap-free');
  assert.ok(pro.ok); if (!pro.ok) return;
  assert.equal(await book.isSwapFree('0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21', 'pro'), false);
  assert.ok((await svc.vote(adm, pro.id, 'approve')).ok);
  assert.equal(await book.isSwapFree('0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21', 'pro'), true);
  const off = await svc.request(fin, 'trading_settings', { section: 'swap_free', input: { kind: 'type', id: 'pro', note: 'Promo month', active: 'false' } }, 'Promo over');
  assert.ok(off.ok); if (!off.ok) return;
  assert.ok((await svc.vote(adm, off.id, 'approve')).ok);
  assert.equal(await book.isSwapFree('0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21', 'pro'), false);
  const one = await svc.request(fin, 'trading_settings', { section: 'swap_free', input: { kind: 'user', id: uid, note: 'Islamic account' } }, 'Customer asked');
  assert.ok(one.ok); if (!one.ok) return;
  assert.ok((await svc.vote(adm, one.id, 'approve')).ok);
  assert.equal(await book.isSwapFree(uid, 'pro'), true);
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'swap_free', input: { kind: 'user', id: '0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21' } }, 'Unknown')), 'invalid');
});

test('GATE (Step 6): broker income is read only and only for admin and finance', () => {
  const as = (roles: ('admin' | 'finance' | 'support' | 'compliance')[], status: 'active' | 'disabled' = 'active') => ({ roles, status }) as Parameters<typeof can>[0];
  assert.ok(can(as(['admin']), 'reports.view') && can(as(['finance']), 'reports.view'));
  assert.ok(!can(as(['support']), 'reports.view') && !can(as(['compliance']), 'reports.view'));
  assert.ok(!can(as([]), 'reports.view'), 'no role, no report');
  assert.ok(!can(as(['admin'], 'disabled'), 'reports.view'), 'disabled staff');
});

test('GATE (Step 27): regulator reports for finance, compliance and admin only', () => {
  const as = (roles: ('admin' | 'finance' | 'support' | 'compliance')[], status: 'active' | 'disabled' = 'active') => ({ roles, status }) as Parameters<typeof can>[0];
  for (const r of ['admin', 'finance', 'compliance'] as const) assert.ok(can(as([r]), 'regulatory.reports'), r);
  assert.ok(!can(as(['support']), 'regulatory.reports'), 'support cannot');
  assert.ok(!can(as(['finance'], 'disabled'), 'regulatory.reports'), 'disabled staff');
});

test('GATE (Step 8): a desk close needs an admin approval; it closes at the market price once', { skip: skip() }, async () => {
  const { TradingService, TradingRepo, formatVolume } = await import('@helogen/trading');
  const trepo = new TradingRepo(db!.query);
  let q = { bidPoints: 108_500, askPoints: 108_510 }; let marketOpen = true;
  const tsvc = new TradingService({ repo: trepo, ledger, realAllowed: async () => 'ok', sessions: { isOpen: async () => marketOpen },
    prices: {
      tradeCheck: async () => ({ ok: true, ...q, digits: 5, ts: Date.now() }),
      symbols: async () => [{ symbol: 'EURUSD', name: 'Euro', category: 'forex' as const, digits: 5, trade: 'open' as const }],
      quotes: async () => new Map([['EURUSD', { ...q, stale: false, ts: Date.now() }]]),
    } });
  const user = await newUser(db!.raw);
  const tid = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test') RETURNING id`, [user.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000))]))[0]!.id);
  const acct = { id: tid, userId: user.id, number: '9', kind: 'real' as const, currency: 'USD', leverage: 100, status: 'active' as const, stopOutPercent: 0, marginCallPercent: 30, cent: false };
  const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
  const tacc = (await money.accounts(actor, [{ id: tid, number: '9', currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }])).find((x) => x.tradingAccountId === tid)!;
  const dep = await money.startDeposit(actor, { accountId: tacc.id, amount: '2000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const hook = psp.finishPayment(dep.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  const accountFor = async (x: string) => (x === tid ? acct : null);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    positions: {
      describe: async (id) => { const p = await trepo.byId(id); return p && p.status === 'open' ? { ticket: p.ticket, symbol: p.symbol, side: p.side, lots: formatVolume(p.volume), account: '9', kind: p.accountKind } : null; },
      close: async (id, requestId, by) => {
        const r = await tsvc.adminClose(accountFor, id, { closedBy: by, closeRequestId: requestId });
        if (!r.ok && r.code === 'market') throw new Error('no price');
        return r.ok ? { closed: true, profitMinor: String(r.position.profitMinor) } : { closed: false, reason: r.code };
      },
    } });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']); const comp = await member(['compliance']);
  assert.ok(!can(sup, 'positions.view') && !can(comp, 'positions.view') && can(fin, 'positions.view') && can(adm, 'positions.view'));
  const o = await tsvc.open(user.id, acct, { symbol: 'EURUSD', side: 'buy', volume: '0.5', idempotencyKey: key() });
  assert.ok(o.ok); if (!o.ok) return;
  for (const who of [sup, comp]) assert.equal(code(await svc.request(who, 'position_close', { positionId: o.position.id }, 'Too risky now')), 'denied');
  assert.equal(code(await svc.request(fin, 'position_close', { positionId: 'not-an-id' }, 'Too risky now')), 'invalid');
  assert.equal(code(await svc.request(fin, 'position_close', { positionId: '00000000-0000-4000-8000-000000000000' }, 'Too risky now')), 'invalid');
  assert.equal(code(await svc.request(fin, 'position_close', { positionId: o.position.id }, '')), 'reason');
  const r = await svc.request(fin, 'position_close', { positionId: o.position.id, extra: 'ignored' }, 'Customer is at the risk limit');
  assert.ok(r.ok); if (!r.ok) return;
  const req = (await repo.request(r.id))!;
  assert.deepEqual(req.payload, { positionId: o.position.id, ticket: o.position.ticket, symbol: 'EURUSD', side: 'buy', lots: '0.50', account: '9', kind: 'real' }, 'only checked fields are kept');
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal((await trepo.byId(o.position.id))!.status, 'open', 'nothing happens before an admin approves');

  // Market closed when approved: the request stays to be run again; the trade stays open.
  marketOpen = false;
  const v = await svc.vote(adm, r.id, 'approve');
  assert.ok(v.ok && v.status === 'executed'); if (!v.ok) return;
  assert.deepEqual(v.result, { error: 'failed', retry: true });
  assert.equal((await trepo.byId(o.position.id))!.status, 'open');
  marketOpen = true; q = { bidPoints: 108_400, askPoints: 108_410 };
  assert.equal(code(await svc.retry(sup, r.id)), 'denied');
  const rr = await svc.retry(adm, r.id);
  assert.ok(rr.ok); if (!rr.ok) return;
  // 0.5 lot bought at 1.08510, closed at the bid 1.08400: −110 points × 5.00 = −55.00.
  assert.deepEqual(rr.result, { closed: true, profitMinor: '-5500' });
  const p = (await trepo.byId(o.position.id))!;
  assert.deepEqual([p.status, p.closeReason, p.closedBy], ['closed', 'admin', fin.id]);
  assert.equal(code(await svc.retry(adm, r.id)), 'not_found', 'done once; never again');
  assert.equal(code(await svc.request(fin, 'position_close', { positionId: o.position.id }, 'Customer is at the risk limit')), 'invalid', 'already closed');
  assert.ok((await db!.raw(`SELECT 1 FROM audit_log WHERE action = 'approval.executed' AND target = $1`, [r.id])).length === 1, 'audited');
});

test('GATE (Step 9): A/B book rules change only after an admin approves', { skip: skip() }, async () => {
  const { RoutingBook, routingSections } = await import('@helogen/trading');
  const { settingsOps } = await import('../src/service.ts');
  const book = new RoutingBook(db!.query, 0);
  const uid = String((await db!.raw(`INSERT INTO users (email, country, password_hash, terms_accepted_at) VALUES ($1, 'BD', 'scrypt$x', now()) RETURNING id`, [`abook-${Date.now()}@example.com`]))[0]!.id);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ ...routingSections(book, async () => ['EURUSD', 'BTCUSD'], async () => ['standard'], async (id) => id === uid) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']);
  const input = { kind: 'user', value: uid, book: 'a', note: 'Large, profitable trader' };
  assert.equal(code(await svc.request(sup, 'trading_settings', { section: 'routing_rules', input }, 'Hedge this customer')), 'denied');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'routing_rules', input: { ...input, value: '0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21' } }, 'Hedge this customer')), 'invalid');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'routing_rules', input: { kind: 'default', book: 'a', active: 'false' } }, 'Switch off')), 'invalid');
  const r = await svc.request(fin, 'trading_settings', { section: 'routing_rules', input }, 'Hedge this customer');
  assert.ok(r.ok); if (!r.ok) return;
  assert.match(String((await repo.request(r.id))!.payload.summary), /Routing Customer .*: no rule → A book/);
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal(await book.bookFor(uid, 'EURUSD'), 'b', 'unchanged before approval');
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.equal(await book.bookFor(uid, 'EURUSD'), 'a');
  assert.equal(await book.bookFor('0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21', 'EURUSD'), 'b', 'other customers stay on the house book');
  await assert.rejects(db!.raw(`UPDATE routing_rules SET book = 'b', request_id = $1 WHERE scope = $2`, [r.id, `user:${uid}`]), /two-person/);
  await assert.rejects(db!.raw(`INSERT INTO routing_rules (scope, book) VALUES ('symbol:BTCUSD', 'a')`, []), /two-person/);
  await assert.rejects(db!.raw(`UPDATE routing_rules SET active = false WHERE scope = 'default'`, []), /two-person|default/);
  const off = await svc.request(fin, 'trading_settings', { section: 'routing_rules', input: { ...input, active: 'false' } }, 'Back to house');
  assert.ok(off.ok); if (!off.ok) return;
  assert.ok((await svc.vote(adm, off.id, 'approve')).ok);
  assert.equal(await book.bookFor(uid, 'EURUSD'), 'b');
});

test('GATE (Step 12): withdrawal limits change only after an admin approves; the new limits apply at once', { skip: skip() }, async () => {
  const { withdrawalLimitSections, levelLimits, MONEY_MESSAGES } = await import('@helogen/money');
  const { settingsOps } = await import('../src/service.ts');
  const customer = await newUser(db!.raw);
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    settings: settingsOps({ ...withdrawalLimitSections(db!.query, async (id) => id === customer.id) }) });
  const adm = await member(['admin']); const fin = await member(['finance']); const sup = await member(['support']); const comp = await member(['compliance']);
  assert.ok(can(fin, 'payments.settings') && !can(sup, 'payments.settings') && !can(comp, 'payments.settings'));
  const level = { level: 'full', perTx: '10000', daily: '20000', monthly: '100000', count: '2' };
  assert.equal(code(await svc.request(sup, 'trading_settings', { section: 'withdrawal_limits', input: level }, 'Fewer withdrawals a day')), 'denied');
  assert.equal(code(await svc.request(comp, 'trading_settings', { section: 'withdrawal_limits', input: level }, 'Fewer withdrawals a day')), 'denied');
  assert.equal(code(await svc.request(fin, 'trading_settings', { section: 'withdrawal_limits', input: { ...level, daily: '200000' } }, 'Daily above monthly')), 'invalid');
  const r = await svc.request(fin, 'trading_settings', { section: 'withdrawal_limits', input: level, rows: [{ kyc_level: 'full', daily_count: null }] }, 'Fewer withdrawals a day');
  assert.ok(r.ok); if (!r.ok) return;
  assert.equal(((await repo.request(r.id))!.payload.rows as { daily_count: number }[])[0]!.daily_count, 2, 'rows are rebuilt from the form on the server');
  assert.equal(code(await svc.vote(fin, r.id, 'approve')), 'denied');
  assert.equal((await levelLimits(db!.query)).find((l) => l.level === 'full')!.dailyCount, 5, 'unchanged before an admin approves');
  await assert.rejects(db!.raw(`UPDATE withdrawal_limits SET daily_count = 2, request_id = $1 WHERE kyc_level = 'full'`, [r.id]), /two-person/);
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  assert.equal((await levelLimits(db!.query)).find((l) => l.level === 'full')!.dailyCount, 2);
  // The new count applies to the next withdrawal (the database reads the limits each time).
  const a: MoneyActor = { user: customer, reauthOk: true, withdrawalLockedUntil: null };
  const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
  const dep = await money.startDeposit(a, { accountId: w.id, amount: '500', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const h = psp.finishPayment(dep.deposit.providerRef!, true, Date.now(), '9988776655')!;
  assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
  const route = (await money.withdrawalRoutes(a))[0]!.route;
  const ask = () => money.requestWithdrawal(a, { accountId: w.id, amount: '10', route, idempotencyKey: key() });
  assert.ok((await ask()).ok); assert.ok((await ask()).ok);
  const third = await ask();
  assert.ok(!third.ok && third.message === MONEY_MESSAGES.limitCount);
  // The customer's own limits (more a day), approved by an admin, override the level.
  const own = await svc.request(fin, 'trading_settings', { section: 'client_withdrawal_limits', input: { userId: customer.id, count: '10', note: 'Market maker' } }, 'Needs more withdrawals');
  assert.ok(own.ok); if (!own.ok) return;
  assert.ok((await svc.vote(adm, own.id, 'approve')).ok);
  assert.ok((await ask()).ok, 'the own limit applies');
  await assert.rejects(db!.raw(`UPDATE client_withdrawal_limits SET daily_count = 1000 WHERE user_id = $1`, [customer.id]), /two-person/);
  const hist = await db!.raw(`SELECT section FROM settings_history WHERE request_id IN ($1, $2) ORDER BY id`, [r.id, own.id]);
  assert.deepEqual(hist.map((x) => x.section), ['withdrawal_limits', 'client_withdrawal_limits']);
  // Put the level back for the other tests in this file.
  const back = await svc.request(fin, 'trading_settings', { section: 'withdrawal_limits', input: { ...level, count: '5' } }, 'Back to default');
  assert.ok(back.ok); if (!back.ok) return;
  assert.ok((await svc.vote(adm, back.id, 'approve')).ok);
});

test('API integrations: a key is saved only encrypted, only by an admin; the database refuses anything else', { skip: skip() }, async () => {
  const { FieldCipher } = await import('@helogen/identity');
  const { IntegrationStore, integrationOps } = await import('../../config/src/integrations.ts');
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const store = new IntegrationStore({ query: db!.query, cipher, env: {}, ttlMs: 0 });
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: true, now: () => nowMs, money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' },
    integrations: integrationOps({ query: db!.query, cipher, store }) });
  const adm = await member(['admin']); const adm2 = await member(['admin']); const fin = await member(['finance']); const comp = await member(['compliance']);
  assert.ok(can(adm, 'integrations.manage') && !can(fin, 'integrations.manage') && !can(comp, 'integrations.manage'));
  const k = 'TMkey_' + randomBytes(10).toString('hex');
  // Only admins may ask; junk is refused with a message.
  assert.equal(code(await svc.request(fin, 'integration_settings', { action: 'save', slot: 'tradermade', values: { apiKey: k } }, 'Bought TraderMade')), 'denied');
  assert.equal(code(await svc.request(adm, 'integration_settings', { action: 'save', slot: 'tradermade', values: { apiKey: 'bad key!' } }, 'Bought TraderMade')), 'invalid');
  assert.equal(code(await svc.request(adm, 'integration_settings', { action: 'save', slot: 'nope', values: {} }, 'Bought TraderMade')), 'invalid');
  assert.equal(code(await svc.request(adm, 'integration_settings', { action: 'disable', slot: 'sanctions' }, 'Turn off sanctions')), 'invalid', 'the sanctions check is never switched off');
  assert.equal((await store.get('tradermade')).on, false);
  const r = await svc.request(adm, 'integration_settings', { action: 'save', slot: 'tradermade', values: { apiKey: k } }, 'Bought TraderMade');
  assert.ok(r.ok && r.status === 'executed', 'an admin saves it directly'); if (!r.ok) return;
  // The key is in no request, no draft (plain) and no audit row.
  const req = (await db!.raw(`SELECT payload::text AS p FROM approval_requests WHERE id = $1`, [r.id]))[0]!;
  assert.ok(!String(req.p).includes(k), 'request holds only a mask');
  assert.ok(String(req.p).includes(k.slice(-4)));
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM audit_log WHERE details::text LIKE $1`, [`%${k}%`]))[0]!.n, 0);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM integration_drafts WHERE sealed::text LIKE $1`, [`%${k}%`]))[0]!.n, 0);
  const a = await store.get('tradermade');
  assert.equal(a.on, true);
  assert.equal(a.values.apiKey, k, 'used at once after approval');
  // A direct SQL write with a request nobody approved is refused.
  const draftId = String((JSON.parse(String(req.p)) as { draftId: string }).draftId);
  const pending = String((await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('integration_settings', $1::jsonb, 'Not approved', $2) RETURNING id`,
    [JSON.stringify({ action: 'save', slot: 'tradermade', draftId }), fin.id]))[0]!.id);
  await assert.rejects(db!.raw(`UPDATE integration_settings SET request_id = $1 WHERE slot = 'tradermade'`, [pending]), /executed two-person request/);
  assert.equal(code(await svc.vote(fin, pending, 'approve')), 'denied', 'finance cannot approve it');
  // An executed request cannot be replayed to put back old values, and a row cannot be deleted.
  await assert.rejects(db!.raw(`UPDATE integration_settings SET sealed = '{}'::jsonb WHERE slot = 'tradermade'`, []));
  await assert.rejects(db!.raw(`DELETE FROM integration_settings WHERE slot = 'tradermade'`, []));
  // Off, then remove the saved key: each by one admin, at once.
  const off = await svc.request(adm2, 'integration_settings', { action: 'disable', slot: 'tradermade' }, 'Stop TraderMade');
  assert.ok(off.ok && off.status === 'executed'); if (!off.ok) return;
  assert.equal((await store.get('tradermade')).on, false);
  assert.equal((await store.get('tradermade')).values.apiKey, k, 'off keeps the key');
  const clear = await svc.request(adm, 'integration_settings', { action: 'clear', slot: 'tradermade' }, 'Contract ended');
  assert.ok(clear.ok && clear.status === 'executed'); if (!clear.ok) return;
  assert.equal((await store.get('tradermade')).values.apiKey, undefined);
  assert.equal(code(await svc.retry(adm, r.id)), 'not_found', 'a finished request cannot run again');
});

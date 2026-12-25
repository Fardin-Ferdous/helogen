/**
 * Customer controls from the staff panel (owner, 2026-12-15), end to end on PostgreSQL: the staff service, the
 * approval rules in the database (0053, 0061), and the packages that own each change, wired exactly as the app does
 * (lib/customer-control.ts). Abuse cases first: the wrong role, made-up or mismatched ids, a non-admin approving,
 * changes that are not possible, and running an effect twice.
 * Sign-in data is set up through the identity package's own test helper and read back as counts: like all staff-app
 * code, this file never names a customer secret column (packages/reports/test/staff-privacy.test.ts).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { CustomerSecurity, FieldCipher, PgCustomerSecurityStore, hashPassword, type ScryptParams } from '@helogen/identity';
import { AccountsService, AccountTypeCatalog, PgAccountsRepo, openOnAccount, type Actor } from '@helogen/accounts';
import { LedgerRepo } from '@helogen/money';
import { SocialRepo } from '@helogen/social';
import { StaffRepo, StaffService, type Role, type Staff } from '@helogen/staff';
import { testDb, newUser, type TestDb } from '../../../packages/money/test/db.ts';
import { RP } from '../../../packages/identity/test/fake-authenticator.ts';
import { seedSignIn, recoveryCodesLeft } from '../../../packages/identity/test/seed.ts';
import { customerControlOps } from '../lib/customer-control.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';

const FAST: ScryptParams = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };
const code = (r: unknown) => (r as { code?: string }).code;
const message = (r: unknown) => (r as { message?: string }).message;
const NOBODY = '00000000-0000-4000-8000-000000000000';

function setup() {
  const q = db!.query;
  const repo = new StaffRepo(q);
  const accounts = new AccountsService({
    repo: new PgAccountsRepo(q), cipher: new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1'), scrypt: FAST,
    catalog: new AccountTypeCatalog(q, 0), realBalance: (id) => new LedgerRepo(q).balanceOfTrading(id), archiveBlock: openOnAccount(q),
  });
  const social = new SocialRepo(q);
  const security = new CustomerSecurity(new PgCustomerSecurityStore(q));
  const ops = customerControlOps({ security, accounts, social });
  const svc = new StaffService({ repo, rp: RP, hardwareOnly: true, devLogin: false, customers: ops,
    money: { approveWithdrawal: async () => ({ ok: false }), rejectWithdrawal: async () => ({ ok: false }), adjust: async () => 'not_found' } });
  const member = async (roles: Role[]): Promise<Staff> => {
    const s = await repo.create({ email: `s${randomBytes(5).toString('hex')}@helogen.test`, name: 'Test Staff', roles });
    if (s === 'exists') throw new Error('staff exists');
    await repo.setStatus(s.id, 'active');
    return { ...s, status: 'active' };
  };
  return { q, repo, svc, ops, accounts, social, security, member };
}

const status = async (userId: string) => String((await db!.raw(`SELECT status FROM users WHERE id = $1`, [userId]))[0]!.status);
const signIn = (userId: string) => seedSignIn(db!.query, userId, { sessions: 1 });
async function realAccount(accounts: AccountsService, userId: string) {
  const actor: Actor = { user: { id: userId, passwordHash: await hashPassword('calm river trading desk', FAST), status: 'active' }, reauthOk: true };
  const type = (await accounts.types('real'))[0]!;
  const r = await accounts.open(actor, { kind: 'real', typeId: type.id, platform: type.platforms[0], currency: type.currencies[0], leverage: type.leverageOptions.at(-1), tradingPassword: 'Trade2026x!' });
  assert.ok(r.ok, `open: ${message(r)}`);
  if (!r.ok) throw new Error();
  return r.account;
}

test('GATE: who may ask for which customer control; others wait for an admin, an admin acts at once', { skip: skip() }, async () => {
  const { svc, security, member } = setup();
  const sessions = async (userId: string) => (await security.state(userId))!.sessions;
  const [sup, comp, fin, adm] = [await member(['support']), await member(['compliance']), await member(['finance']), await member(['admin'])];
  const cust = (await newUser(db!.raw)).id;
  await signIn(cust); await signIn(cust);
  const ask = (who: Staff, action: string, extra: Record<string, unknown> = {}, reason = 'Customer called about a stolen phone') =>
    svc.request(who, 'customer_control', { action, customerId: cust, ...extra }, reason);

  // Wrong role for the action: refused before anything is saved.
  assert.equal(code(await ask(sup, 'unlock')), 'denied', 'support cannot unlock');
  assert.equal(code(await ask(sup, 'reset_two_step')), 'denied', 'support cannot remove 2-step sign-in');
  assert.equal(code(await ask(fin, 'lock')), 'denied', 'finance does not lock sign-in');
  assert.equal(code(await ask(sup, 'leverage', { accountId: NOBODY, leverage: 100 })), 'denied');
  assert.equal(code(await ask(comp, 'close_strategy', { strategyId: NOBODY }, 'ok')), 'reason', 'a reason is needed');
  // Junk and made-up ids.
  for (const bad of [{ action: 'drop_tables' }, { action: 'lock', customerId: "1' OR '1'='1" }, { action: 'lock', customerId: null }]) {
    assert.equal(code(await svc.request(adm, 'customer_control', bad, 'Testing bad input')), 'invalid', JSON.stringify(bad));
  }
  assert.equal(message(await svc.request(adm, 'customer_control', { action: 'lock', customerId: NOBODY }, 'Testing a made-up id')), 'Customer not found.');
  assert.equal(message(await ask(adm, 'reset_two_step')), 'This customer has no 2-step sign-in.');

  // Support asks to lock: nothing happens until an admin approves; nobody else can approve.
  const lock = await ask(sup, 'lock');
  assert.ok(lock.ok && lock.status === 'pending');
  if (!lock.ok) return;
  assert.equal(await status(cust), 'active');
  assert.equal(await sessions(cust), 2);
  assert.equal(code(await svc.vote(sup, lock.id, 'approve')), 'denied', 'the asker cannot approve');
  assert.equal(code(await svc.vote(comp, lock.id, 'approve')), 'denied', 'compliance cannot approve');
  // Straight SQL cannot carry it out either (0053): executed needs an active admin's approve vote.
  await assert.rejects(db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1 RETURNING id`, [lock.id]));
  const ok = await svc.vote(adm, lock.id, 'approve');
  assert.ok(ok.ok && ok.status === 'executed');
  assert.equal(await status(cust), 'locked');
  assert.equal(await sessions(cust), 0, 'every session ended');
  assert.equal(message(await ask(sup, 'lock')), 'This customer is locked already.');
  assert.equal(message(await ask(adm, 'sign_out')), 'This customer is not signed in anywhere.');

  // Compliance asks to unlock; an admin's own request happens at once.
  const unlock = await ask(comp, 'unlock', {}, 'Phone found, customer verified by PIN');
  assert.ok(unlock.ok && unlock.status === 'pending');
  if (!unlock.ok) return;
  assert.ok((await svc.vote(adm, unlock.id, 'approve')).ok);
  assert.equal(await status(cust), 'active');
  await signIn(cust);
  const out = await ask(adm, 'sign_out', {}, 'Customer asked to end all sessions');
  assert.ok(out.ok && out.status === 'executed');
  assert.equal(await sessions(cust), 0);

  // Every request and decision is in the hash-chained audit log.
  const rows = await db!.raw(`SELECT action FROM audit_log WHERE target IN ($1, $2, $3)`, [lock.id, unlock.id, out.ok ? out.id : '']);
  for (const a of ['approval.requested', 'approval.approve', 'approval.executed']) assert.ok(rows.some((r) => r.action === a), a);
});

test('2-step reset: compliance asks, an admin approves; factors go, withdrawals pause, a repeat changes nothing more', { skip: skip() }, async () => {
  const { svc, ops, security, member } = setup();
  const [comp, adm] = [await member(['compliance']), await member(['admin'])];
  const cust = (await newUser(db!.raw)).id;
  await seedSignIn(db!.query, cust, { sessions: 1, authenticator: true, recoveryCodes: 2, passkeys: 1 });
  assert.deepEqual(await security.state(cust), { status: 'active', twoStep: true, sessions: 1 });
  await db!.raw(`UPDATE users SET security_changed_at = now() - interval '3 days' WHERE id = $1 RETURNING id`, [cust]);
  const r = await svc.request(comp, 'customer_control', { action: 'reset_two_step', customerId: cust }, 'Lost phone, identity checked by video call');
  assert.ok(r.ok && r.status === 'pending');
  if (!r.ok) return;
  assert.ok((await svc.vote(adm, r.id, 'approve')).ok);
  const left = (await db!.raw(`SELECT (SELECT security_changed_at > now() - interval '1 minute' FROM users WHERE id = $1) AS fresh,
    (SELECT count(*) FROM outbox WHERE payload->>'template' = 'security_change' AND payload->>'to' = (SELECT email FROM users WHERE id = $1)) AS mails`, [cust]))[0]!;
  assert.deepEqual([left.fresh, Number(left.mails)], [true, 1], 'withdrawals pause; one email');
  assert.deepEqual(await security.state(cust), { status: 'active', twoStep: false, sessions: 0 }, 'app, passkeys and sessions gone');
  assert.equal(await recoveryCodesLeft(db!.query, cust), 0, 'recovery codes gone');
  // The effect run again (as "Try again" would): nothing more removed, no second email.
  const again = await ops.apply('reset_two_step', { customerId: cust }, r.id);
  assert.deepEqual(again, { done: true, authenticator: false, passkeys: 0, sessionsEnded: 0 });
  assert.equal(Number((await db!.raw(`SELECT count(*) AS n FROM outbox WHERE payload->>'template' = 'security_change' AND payload->>'to' = (SELECT email FROM users WHERE id = $1)`, [cust]))[0]!.n), 1);
});

test('trading accounts and copy strategies: finance and compliance ask, an admin approves; mismatched ids find nothing', { skip: skip() }, async () => {
  const { svc, ops, accounts, social, member } = setup();
  const [fin, comp, adm, sup] = [await member(['finance']), await member(['compliance']), await member(['admin']), await member(['support'])];
  const cust = (await newUser(db!.raw)).id;
  const other = (await newUser(db!.raw)).id;
  const acct = await realAccount(accounts, cust);
  const view = (await accounts.staffView(cust, acct.id))!;
  const target = view.leverageOptions.find((l) => l !== view.leverage)!;
  const ask = (who: Staff, action: string, extra: Record<string, unknown>) => svc.request(who, 'customer_control', { action, customerId: cust, ...extra }, 'Customer asked by email');

  assert.equal(message(await svc.request(fin, 'customer_control', { action: 'leverage', customerId: other, accountId: acct.id, leverage: target }, 'Wrong customer')), 'Account not found.', 'account of another customer');
  assert.equal(message(await ask(fin, 'leverage', { accountId: acct.id, leverage: view.leverage })), `The leverage is 1:${view.leverage} already.`);
  assert.equal(message(await ask(fin, 'leverage', { accountId: acct.id, leverage: 7 })), 'Choose a leverage from the list.');
  assert.equal(code(await ask(fin, 'leverage', { accountId: acct.id, leverage: '100; DROP TABLE users' })), 'invalid');
  assert.equal(code(await ask(sup, 'archive_account', { accountId: acct.id })), 'denied', 'support does not change trading accounts');

  const lev = await ask(fin, 'leverage', { accountId: acct.id, leverage: target });
  assert.ok(lev.ok && lev.status === 'pending');
  if (!lev.ok) return;
  assert.equal((await accounts.staffView(cust, acct.id))!.leverage, view.leverage, 'nothing changes before an admin approves');
  assert.ok((await svc.vote(adm, lev.id, 'approve')).ok);
  assert.equal((await accounts.staffView(cust, acct.id))!.leverage, target);
  assert.deepEqual(await ops.apply('leverage', { customerId: cust, accountId: acct.id, leverage: target }, lev.id), { done: true, changed: false, from: target, to: target }, 'a repeat changes nothing');

  // A running copy strategy on the account stops archiving it; compliance asks to close the strategy first.
  const strategyId = await social.createStrategy({ userId: cust, tradingAccountId: acct.id, name: 'Calm Trend', description: '', commissionBp: 1000, minInvestmentMinor: 10_000n });
  assert.equal(typeof strategyId, 'string');
  assert.equal(message(await ask(adm, 'archive_account', { accountId: acct.id })), 'Close the copy-trading strategy on this account first.');
  assert.equal(message(await svc.request(comp, 'customer_control', { action: 'close_strategy', customerId: other, strategyId }, 'Wrong customer')), 'Strategy not found.');
  assert.equal(code(await ask(fin, 'close_strategy', { strategyId })), 'denied', 'finance does not close strategies');
  const close = await ask(comp, 'close_strategy', { strategyId });
  assert.ok(close.ok && close.status === 'pending');
  if (!close.ok) return;
  assert.ok((await svc.vote(adm, close.id, 'approve')).ok);
  assert.equal((await social.strategy(String(strategyId)))!.status, 'closed');
  assert.equal(message(await ask(comp, 'close_strategy', { strategyId })), 'This strategy is closed already.');

  // Now it can be archived (an admin: at once), then finance asks to reinstate it.
  const arch = await ask(adm, 'archive_account', { accountId: acct.id });
  assert.ok(arch.ok && arch.status === 'executed');
  assert.equal((await accounts.staffView(cust, acct.id))!.status, 'archived');
  assert.equal(message(await ask(fin, 'leverage', { accountId: acct.id, leverage: view.leverage })), 'This account is archived. Reinstate it first.');
  const back = await ask(fin, 'reinstate_account', { accountId: acct.id });
  assert.ok(back.ok && back.status === 'pending');
  if (!back.ok) return;
  assert.ok((await svc.vote(adm, back.id, 'approve')).ok);
  assert.equal((await accounts.staffView(cust, acct.id))!.status, 'active');
  const events = await db!.raw(`SELECT action, details->>'by' AS by, details->>'request' AS req FROM account_events WHERE account_id = $1 AND details->>'by' = 'staff' ORDER BY id`, [acct.id]);
  assert.deepEqual(events.map((e) => [e.action, e.req]), [['leverage', lev.id], ['archive', arch.ok ? arch.id : ''], ['reinstate', back.id]], 'the account history names each request');
});

test('the database takes the new kind and nothing else', { skip: skip() }, async () => {
  const { member } = setup();
  const adm = await member(['admin']);
  await assert.rejects(db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by, expires_at) VALUES ('customer_takeover', '{}', 'Testing the check', $1, now() + interval '1 day') RETURNING id`, [adm.id]));
  const ok = await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by, expires_at) VALUES ('customer_control', '{"action":"lock"}', 'Testing the check', $1, now() + interval '1 day') RETURNING id`, [adm.id]);
  assert.equal(ok.length, 1);
});

/**
 * MetaTrader bridge (platform brief Step 10): MT4/MT5 accounts get a login on the server, then every change in order:
 * outbox jobs and every ledger posting (written by the database with the posting). Retries with growing waits, a
 * refused job stops that account's queue until staff try again, sealed passwords are removed once used, the sandbox
 * is refused in production, and the database refuses any change to a finished job or a linked login.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { BridgeDispatcher, SandboxBridge, bridgeOverview, type BridgeJob } from '../src/bridge.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const open = { call: <T>(f: () => Promise<T>) => f() };

test('sandbox bridge: refused in production; idempotent; refuses unknown logins and overdrawing', async () => {
  const sb = new SandboxBridge();
  assert.throws(() => new BridgeDispatcher({ query: async () => [], bridge: sb, production: true, breaker: open, unseal: () => null }), /production/);
  const base = { platform: 'mt5' as const, server: 'Helogen-Test', login: '20000001' };
  const o: BridgeJob = { ...base, type: 'account_open', id: 'hb-1', group: 'standard', currency: 'USD', leverage: 100, password: 'Secret-1', kind: 'real', demoBalanceMinor: null };
  assert.deepEqual(await sb.send(o), { ref: 'sbx-hb-1', login: '20000001' });
  assert.deepEqual(await sb.send(o), { ref: 'sbx-hb-1', login: '20000001' }, 'same answer for the same job');
  await assert.rejects(sb.send({ ...o, id: 'hb-2' }), /taken/);
  await assert.rejects(sb.send({ ...base, login: '1', type: 'leverage', id: 'hb-3', leverage: 50 }), /no such login/);
  await sb.send({ ...base, type: 'balance', id: 'hb-4', amountMinor: '500', comment: 'x' });
  await assert.rejects(sb.send({ ...base, type: 'balance', id: 'hb-5', amountMinor: '-501', comment: 'x' }), /not enough/);
  assert.equal(await sb.balanceOf('mt5', 'Helogen-Test', '20000001'), 500n);
  assert.ok(sb.passwordIs('mt5', 'Helogen-Test', '20000001', 'Secret-1'));
});

test('full flow: login linked, money mirrored in order, retries, refusal, staff retry, reconcile, database refusals', { skip: skip() }, async () => {
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const ledger = new LedgerRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const user = await newUser(db!.raw);
  const number = String(20_000_000 + Math.floor(Math.random() * 70_000_000));
  const mk = async (platform: string, n: string) => String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', $3, 'USD', 200, 'scrypt$x', 'Helogen-Test') RETURNING id`, [user.id, n, platform]))[0]!.id);
  const id = await mk('mt5', number);
  const helogen = await mk('helogen', String(Number(number) + 1));
  const job = async (accountId: string, type: string, extra: Record<string, unknown> = {}) =>
    String((await db!.raw(`INSERT INTO outbox (kind, dedupe_key, payload) VALUES ('trading', $1, $2::jsonb) RETURNING id`, [`t-${key()}`, JSON.stringify({ type, accountId, ...extra })]))[0]!.id);
  const openJob = await job(id, 'account_open', { passwordSealed: cipher.encrypt('Trade-Pass-1', `trading:${id}`) });
  const hJob = await job(helogen, 'account_open', { passwordSealed: cipher.encrypt('x', `trading:${helogen}`) });
  assert.equal((await db!.raw(`SELECT status FROM bridge_accounts WHERE trading_account_id = $1`, [id]))[0]!.status, 'pending', 'an MT5 account is bridged at once');
  assert.equal((await db!.raw(`SELECT 1 FROM bridge_accounts WHERE trading_account_id = $1`, [helogen])).length, 0, 'a Helogen Terminal account is not');

  // A deposit before the login exists: its balance job is written with the posting and waits.
  const actor = { user, reauthOk: true, withdrawalLockedUntil: null } as MoneyActor;
  const accs = await money.accounts(actor, [{ id, number, currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
  const dep = await money.startDeposit(actor, { accountId: accs.find((x) => x.tradingAccountId === id)!.id, amount: '300', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const hook = psp.finishPayment(dep.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  const bal = await db!.raw(`SELECT kind, amount_minor, status FROM bridge_sync WHERE trading_account_id = $1`, [id]);
  assert.deepEqual(bal.map((r) => [r.kind, String(r.amount_minor), r.status]), [['balance', '30000', 'pending']]);

  let mode: 'ok' | 'down' | 'refuse' = 'ok';
  let refuseType = '';
  const sb = new SandboxBridge({ mode: (j) => (j.type === refuseType || refuseType === '' ? mode : 'ok') });
  const unseal = (s: string, a: string) => { try { return cipher.decrypt(s, `trading:${a}`); } catch { return null; } };
  const br = new BridgeDispatcher({ query: db!.query, bridge: sb, production: false, breaker: open, unseal, maxAttempts: 4 });
  const only = [id, helogen];
  assert.equal((await br.run(50, only)).done, 0, 'nothing runs before the open job is taken in');
  assert.equal(await br.intake(50, only), 2);
  assert.equal(await br.intake(50, only), 0, 'taken in once');
  const hj = (await db!.raw(`SELECT sent_at, payload ? 'passwordSealed' AS has FROM outbox WHERE id = $1`, [hJob]))[0]!;
  assert.ok(hj.sent_at, 'Helogen Terminal job: nothing to send');
  assert.equal(hj.has, false, 'and no sealed password kept');
  assert.deepEqual(await br.run(50, only), { done: 2, failed: 0, retry: 0 }, 'open first, then the balance job with the new login');
  const ba = (await db!.raw(`SELECT login::text, status, provider FROM bridge_accounts WHERE trading_account_id = $1`, [id]))[0]!;
  assert.deepEqual([ba.login, ba.status, ba.provider], [number, 'active', 'sandbox'], 'the login is the account number');
  assert.ok(sb.passwordIs('mt5', 'Helogen-Test', number, 'Trade-Pass-1'), 'the customer\'s own trading password');
  assert.equal((await db!.raw(`SELECT payload ? 'passwordSealed' AS has FROM outbox WHERE id = $1`, [openJob]))[0]!.has, false, 'sealed password removed once used');
  assert.equal(await sb.balanceOf('mt5', 'Helogen-Test', number), 30_000n);

  // Server down: the leverage job is tried again later, and the next job for the account waits behind it.
  await job(id, 'leverage', { leverage: 500 });
  await br.intake(50, only);
  mode = 'down';
  assert.deepEqual(await br.run(50, only), { done: 0, failed: 0, retry: 1 });
  const lv = (await db!.raw(`SELECT attempts, last_error, next_try_at > now() AS later FROM bridge_sync WHERE trading_account_id = $1 AND kind = 'leverage'`, [id]))[0]!;
  assert.deepEqual([lv.attempts, lv.later], [1, true]);
  assert.match(String(lv.last_error), /not answering/);
  mode = 'ok';
  await job(id, 'trading_password', { passwordSealed: cipher.encrypt('Trade-Pass-2', `trading:${id}`) });
  await br.intake(50, only);
  assert.equal((await br.run(50, only)).done, 0, 'the password job waits behind the leverage job');
  await db!.raw(`UPDATE bridge_sync SET next_try_at = now() WHERE trading_account_id = $1 AND status = 'pending'`, [id]);
  assert.equal((await br.run(50, only)).done, 2);
  assert.ok(sb.passwordIs('mt5', 'Helogen-Test', number, 'Trade-Pass-2'));

  // Refused for good: the queue stops; a password that cannot be read is refused too. Staff try again.
  refuseType = 'balance'; mode = 'refuse';
  const w = await money.startDeposit(actor, { accountId: accs.find((x) => x.tradingAccountId === id)!.id, amount: '20', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(w.ok); if (!w.ok) return;
  const h2 = psp.finishPayment(w.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', h2.body, { signature: h2.headers['x-demo-signature']!, timestamp: h2.headers['x-demo-timestamp']! }), 'ok');
  await job(id, 'archive');
  await br.intake(50, only);
  assert.deepEqual(await br.run(50, only), { done: 0, failed: 1, retry: 0 });
  assert.equal((await br.run(50, only)).done, 0, 'the archive job waits behind the refused one');
  const failed = (await db!.raw(`SELECT id::text FROM bridge_sync WHERE trading_account_id = $1 AND status = 'failed'`, [id]))[0]!.id as string;
  await assert.rejects(db!.raw(`UPDATE bridge_sync SET status = 'pending', done_at = NULL WHERE id = $1`, [failed]), /finished/, 'only staff may try again');
  const staff = String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Bridge Test', '{finance}', 'active') RETURNING id`, [`bridge-${key()}@helogen.local`]))[0]!.id);
  assert.equal(await br.retry('not-a-number', staff), false);
  refuseType = ''; mode = 'ok';
  assert.equal(await br.retry(failed, staff), true);
  assert.equal(await br.retry(failed, staff), false, 'only a failed job');
  assert.equal((await br.run(50, only)).done, 2);
  assert.equal(await sb.balanceOf('mt5', 'Helogen-Test', number), 32_000n);
  await job(id, 'trading_password', { passwordSealed: 'k1:bad:bad:bad' });
  await br.intake(50, only);
  assert.deepEqual(await br.run(50, only), { done: 0, failed: 1, retry: 0 });
  assert.match(String((await db!.raw(`SELECT last_error FROM bridge_sync WHERE trading_account_id = $1 AND status = 'failed'`, [id]))[0]!.last_error), /set a new one/);

  // Reconcile: the server matches what was sent; a difference is found.
  assert.deepEqual(await br.reconcile(50, only), { checked: 1, mismatches: [] });
  sb.accounts.get(`mt5:Helogen-Test:${number}`)!.balance += 1n;
  assert.equal((await br.reconcile(50, only)).mismatches[0]!.server, 32_001n);
  const ov = await bridgeOverview(db!.query, 500);
  const row = ov.rows.find((r) => r.number === number)!;
  assert.deepEqual([row.linked, row.failed, row.sentMinor, row.ledgerMinor], [true, 1, 32_000n, 32_000n]);
  assert.ok(ov.failedJobs.some((j) => j.number === number && j.kind === 'trading_password'));

  // An MT account that never had an open job gets one (random password; the customer sets their own later).
  const lost = await mk('mt5', String(Number(number) + 2));
  await br.intake(50, [lost]);
  assert.equal(await br.intake(50, [lost]), 0, 'repaired once');
  assert.deepEqual(await br.run(50, [lost]), { done: 1, failed: 0, retry: 0 });
  assert.equal((await db!.raw(`SELECT status FROM bridge_accounts WHERE trading_account_id = $1`, [lost]))[0]!.status, 'active');

  // The database refuses changes to finished jobs, linked logins and the platform, and invented jobs.
  await assert.rejects(db!.raw(`UPDATE bridge_sync SET amount_minor = 1 WHERE trading_account_id = $1 AND kind = 'balance'`, [id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE bridge_sync SET mt_ref = 'x' WHERE trading_account_id = $1 AND status = 'done'`, [id]), /finished/);
  await assert.rejects(db!.raw(`DELETE FROM bridge_sync WHERE trading_account_id = $1`, [id]), /append-only/);
  await assert.rejects(db!.raw(`UPDATE bridge_accounts SET login = 1 WHERE trading_account_id = $1`, [id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE trading_accounts SET platform = 'helogen' WHERE id = $1`, [id]), /fixed/);
  await assert.rejects(db!.raw(`INSERT INTO bridge_sync (trading_account_id, kind, amount_minor, status, mt_ref, done_at) VALUES ($1, 'balance', 5, 'done', 'x', now())`, [id]), /starts pending/);
  const other = String((await db!.raw(`SELECT p.id FROM postings p JOIN ledger_accounts a ON a.id = p.account_id WHERE a.trading_account_id IS DISTINCT FROM $1 ORDER BY p.id DESC LIMIT 1`, [id]))[0]!.id);
  await assert.rejects(db!.raw(`INSERT INTO bridge_sync (trading_account_id, kind, posting_id, amount_minor) VALUES ($1, 'balance', $2, 7)`, [id, other]), /copy a posting/, 'no invented money');
});

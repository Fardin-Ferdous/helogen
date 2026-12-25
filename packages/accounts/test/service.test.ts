/**
 * Accounts flows and the Phase 3 attack tests: no cross-user access, re-auth for sensitive
 * changes, trading password rules, demo-only balance, archive rules, limits, hostile input.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { FieldCipher, hashPassword, RateLimiter, MemoryStore, type ScryptParams } from '@helogen/identity';
import { AccountsService, ACCOUNT_MESSAGES, tradingPasswordOk, type Actor } from '../src/service.ts';
import { MemoryAccountsRepo } from '../src/repo.ts';
import { ACCOUNT_TYPES, ACCOUNT_LIMITS, ACCOUNT_WRITE_LIMIT, validateTypes } from '../src/types.ts';

const FAST: ScryptParams = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };
const LOGIN_PW = 'calm river trading desk';
const TRADE_PW = 'Trade2026x!';
let repo: MemoryAccountsRepo;
let svc: AccountsService;
let cipher: FieldCipher;
let alice: Actor; let bob: Actor;
let realMoney: Map<string, bigint>;

beforeEach(async () => {
  repo = new MemoryAccountsRepo();
  cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  realMoney = new Map();
  svc = new AccountsService({ repo, cipher, scrypt: FAST, realBalance: async (id) => realMoney.get(id) ?? 0n });
  const hash = await hashPassword(LOGIN_PW, FAST);
  alice = { user: { id: randomUUID(), passwordHash: hash, status: 'active' }, reauthOk: false };
  bob = { user: { id: randomUUID(), passwordHash: hash, status: 'active' }, reauthOk: false };
});

const open = (actor: Actor, over: Record<string, unknown> = {}) =>
  svc.open(actor, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, nickname: 'My demo', tradingPassword: TRADE_PW, ...over });
const fresh = (a: Actor): Actor => ({ ...a, reauthOk: true });
const codeOf = (r: { ok: true } | { ok: false; code: string }) => (r.ok ? 'ok' : r.code);

test('account type config is valid and has the expected types', async () => {
  assert.deepEqual(validateTypes(), []);
  assert.deepEqual(ACCOUNT_TYPES.map((t) => t.id), ['standard', 'cent', 'pro', 'raw', 'zero']);
  assert.ok(validateTypes([{ ...ACCOUNT_TYPES[0]!, stopOutPercent: 90 }]).length > 0, 'bad config is caught');
  assert.equal((await svc.types('demo')).some((t) => t.id === 'cent'), false, 'cent is real-only');
});

test('open a demo account: random number, demo balance, sealed password to the server queue', async () => {
  const r = await open(alice);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.match(r.account.number, /^[5-9]\d{7}$/);
  assert.equal(r.account.balanceMinor, 1_000_000n, '10,000.00 USD default');
  assert.equal(r.account.server, 'Helogen-Demo');
  const job = [...repo.outbox.values()][0]!;
  assert.equal(job.kind, 'trading');
  assert.equal(job.payload.type, 'account_open');
  assert.ok(!JSON.stringify(job).includes(TRADE_PW), 'password never in plain text');
  assert.equal(cipher.decrypt(String(job.payload.passwordSealed), `trading:${r.account.id}`), TRADE_PW);
  assert.throws(() => cipher.decrypt(String(job.payload.passwordSealed), `trading:${randomUUID()}`), 'sealed to this account only');
  assert.match(repo.passwordHashes.get(r.account.id)!, /^scrypt\$/, 'only a hash is stored');
  assert.ok(!('tradingPasswordHash' in (await repo.get(alice.user.id, r.account.id))!), 'and it is never read back');
});

test('open a real account: number range, no demo balance, JPY has no decimals', async () => {
  const r = await open(alice, { kind: 'real', currency: 'JPY', typeId: 'pro' });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.match(r.account.number, /^[1-4]\d{7}$/);
  assert.equal(r.account.balanceMinor, 0n);
  const d = await open(alice, { currency: 'JPY', demoBalanceUnits: 500 });
  assert.ok(d.ok && d.account.balanceMinor === 500n);
});

test('open: every choice is checked against the account type', async () => {
  assert.equal((await open(alice, { typeId: 'gold' })).ok, false);
  assert.equal((await open(alice, { typeId: 'cent' })).ok, false, 'cent cannot be demo');
  assert.equal((await open(alice, { platform: 'mt6' })).ok, false, 'unknown platform');
  assert.equal((await open(alice, { platform: 'helogen' })).ok, true, 'Helogen Terminal platform');
  assert.equal((await open(alice, { typeId: 'raw', currency: 'JPY' })).ok, false, 'commission types need a currency with cents');
  assert.equal((await open(alice, { currency: 'BTC' })).ok, false);
  assert.equal((await open(alice, { leverage: 3000 })).ok, false);
  assert.equal((await open(alice, { leverage: 333 })).ok, true, 'custom leverage inside the range');
  for (const bad of [0, -5, 2.5, 2001, Number.NaN]) assert.equal((await open(alice, { leverage: bad })).ok, false, String(bad));
  assert.equal((await open(alice, { nickname: 'x'.repeat(41) })).ok, false);
  assert.equal((await open(alice, { demoBalanceUnits: 0 })).ok, false);
  assert.equal((await open(alice, { demoBalanceUnits: 1_000_001 })).ok, false);
  assert.equal((await open(alice, { kind: 'admin' })).ok, false);
});

test('trading password: platform rules and must differ from the sign-in password', async () => {
  assert.equal(tradingPasswordOk('Trade2026x!'), true);
  for (const bad of ['NoSpecial12', 'short1A', 'alllowercase1', 'ALLUPPER123', 'NoDigitsHere', 'Has Space1a', 'Waytoolongpassword1', 'Pässwort12']) assert.equal(tradingPasswordOk(bad), false, bad);
  const same = await svc.open({ ...alice, user: { ...alice.user, passwordHash: await hashPassword('Trade2026x!', FAST) } }, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, tradingPassword: 'Trade2026x!' });
  assert.deepEqual(same, { ok: false, code: 'password', message: ACCOUNT_MESSAGES.pwSame });
});

test('attack: another user\'s account looks exactly like a missing one', async () => {
  const r = await open(alice); if (!r.ok) return assert.fail();
  const id = r.account.id;
  assert.equal(await svc.get(bob, id), null);
  assert.deepEqual(await svc.history(bob, id), []);
  const missing = { ok: false, code: 'not_found', message: ACCOUNT_MESSAGES.notFound };
  assert.deepEqual(await svc.rename(bob, id, 'mine'), missing);
  assert.deepEqual(await svc.changeLeverage(fresh(bob), id, 2000), missing);
  assert.deepEqual(await svc.changeTradingPassword(fresh(bob), id, 'Hacked2026x'), missing);
  assert.deepEqual(await svc.setDemoBalance(bob, id, 999_999), missing);
  assert.deepEqual(await svc.archive(bob, id), missing);
  assert.deepEqual(await svc.reinstate(bob, id), missing);
  assert.deepEqual(await svc.rename(bob, randomUUID(), 'x'), missing, 'same answer for an id that does not exist');
  const still = (await svc.get(alice, id))!;
  assert.equal(still.nickname, 'My demo'); assert.equal(still.leverage, 500); assert.equal(still.status, 'active');
});

test('leverage and trading password need a fresh "confirm it is you"', async () => {
  const r = await open(alice); if (!r.ok) return assert.fail();
  assert.equal((await svc.changeLeverage(alice, r.account.id, 100)).ok, false);
  assert.equal((await svc.changeTradingPassword(alice, r.account.id, 'NewTrade2027!')).ok, false);
  assert.deepEqual(await svc.changeLeverage(fresh(alice), r.account.id, 100), { ok: true });
  assert.equal((await svc.changeLeverage(fresh(alice), r.account.id, 2001)).ok, false, 'never above the type maximum');
  assert.deepEqual(await svc.changeTradingPassword(fresh(alice), r.account.id, 'NewTrade2027!'), { ok: true });
  assert.equal((await svc.changeTradingPassword(fresh(alice), r.account.id, LOGIN_PW)).ok, false);
  const ev = await svc.history(alice, r.account.id);
  assert.deepEqual(ev.map((e) => e.action), ['trading_password', 'leverage', 'open']);
  assert.ok(!JSON.stringify(ev).includes('NewTrade2027!'), 'no password in history');
});

test('rename cleans the name; hostile text is stored as plain text', async () => {
  const r = await open(alice); if (!r.ok) return assert.fail();
  await svc.rename(alice, r.account.id, '  <script>alert(1)</script>‮ ');
  assert.equal((await svc.get(alice, r.account.id))!.nickname, '<script>alert(1)</script>', 'trimmed, invisible direction mark removed; React shows it as text');
  assert.equal((await svc.rename(alice, r.account.id, 'y'.repeat(41))).ok, false);
});

test('demo balance: demo only, 1 to 1,000,000', async () => {
  const demo = await open(alice); const real = await open(alice, { kind: 'real' });
  if (!demo.ok || !real.ok) return assert.fail();
  assert.deepEqual(await svc.setDemoBalance(alice, demo.account.id, 50_000), { ok: true });
  assert.equal((await svc.get(alice, demo.account.id))!.balanceMinor, 5_000_000n);
  assert.equal(codeOf(await svc.setDemoBalance(alice, real.account.id, 50_000)), 'demo_only');
  for (const bad of [0, -5, 1.5, 1_000_001, 'lots', '1e9']) assert.equal((await svc.setDemoBalance(alice, demo.account.id, bad)).ok, false, String(bad));
});

test('archive and reinstate; a real account with money cannot be archived', async () => {
  const real = await open(alice, { kind: 'real' }); if (!real.ok) return assert.fail();
  realMoney.set(real.account.id, 1n);
  assert.equal(codeOf(await svc.archive(alice, real.account.id)), 'has_money');
  realMoney.set(real.account.id, 0n);
  assert.deepEqual(await svc.archive(alice, real.account.id), { ok: true });
  assert.equal(codeOf(await svc.changeLeverage(fresh(alice), real.account.id, 100)), 'archived');
  assert.deepEqual(await svc.reinstate(alice, real.account.id), { ok: true });
});

test('active-account limit per kind, also when requests race', async () => {
  const results = await Promise.all(Array.from({ length: ACCOUNT_LIMITS.demoActive + 3 }, () => open(alice)));
  assert.equal(results.filter((r) => r.ok).length, ACCOUNT_LIMITS.demoActive);
  assert.equal(results.filter((r) => !r.ok && r.code === 'limit').length, 3);
  assert.equal((await open(alice, { kind: 'real' })).ok, true, 'real accounts have their own limit');
});

test('hostile input shapes never crash', async () => {
  for (const raw of [null, 'x', [], { kind: 'demo' }, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: '500; DROP TABLE', tradingPassword: TRADE_PW }]) {
    const r = await svc.open(alice, raw);
    assert.equal(r.ok, false);
  }
  assert.equal(await svc.get(alice, { $ne: null }), null);
  assert.equal((await svc.rename(alice, ['x'], 'y')).ok, false);
});

test('attack: heavy actions are rate-limited per user', async () => {
  const limited = new AccountsService({ repo, cipher, scrypt: FAST, limiter: new RateLimiter(new MemoryStore()) });
  const results = [];
  for (let i = 0; i <= ACCOUNT_WRITE_LIMIT.max; i++) results.push(await limited.open(alice, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, tradingPassword: 'bad' }));
  assert.equal(codeOf(results.at(-1)!), 'slow_down', 'even failed attempts count');
  assert.equal(codeOf(await limited.open(bob, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, tradingPassword: TRADE_PW })), 'ok', 'other users are not affected');
});

test('attack: archive-and-reopen cannot create endless accounts', async () => {
  for (let i = 0; i < ACCOUNT_LIMITS.demoTotal; i++) {
    const r = await repo.create({ userId: alice.user.id, number: String(50_000_000 + i), kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, nickname: '', tradingPasswordHash: 'scrypt$x', demoBalanceMinor: 1n, server: 'd' }, 1_000);
    if (typeof r === 'object') await repo.archive(alice.user.id, r.id, new Date());
  }
  assert.equal(codeOf(await open(alice)), 'total');
});

/* ---------------- staff controls (owner, 2026-12-15): only for an executed request an admin approved ---------------- */
test('staff leverage: same type rules, needs no "confirm it is you", only with the right customer, repeat changes nothing', async () => {
  const r = await open(alice); if (!r.ok) return assert.fail();
  const id = r.account.id;
  assert.equal((await svc.staffView(bob.user.id, id)), null, 'another customer id finds nothing');
  assert.deepEqual((await svc.staffView(alice.user.id, id))!.leverageOptions, [2, 20, 50, 100, 200, 400, 500, 600, 800, 1000, 2000]);
  for (const bad of [0, -100, 2001, 1.5, '100; DROP TABLE', null, NaN]) assert.equal(codeOf(await svc.staffSetLeverage(alice.user.id, id, bad, 'req-x')), 'leverage', String(bad));
  assert.equal(codeOf(await svc.staffSetLeverage(bob.user.id, id, 100, 'req-x')), 'not_found', 'customer and account must match');
  assert.equal(codeOf(await svc.staffSetLeverage(alice.user.id, 'nope', 100, 'req-x')), 'not_found');
  const jobs = repo.outbox.size;
  assert.deepEqual(await svc.staffSetLeverage(alice.user.id, id, 100, 'req-1'), { ok: true, changed: true, from: 500, to: 100 });
  assert.equal((await repo.get(alice.user.id, id))!.leverage, 100);
  assert.equal(repo.outbox.size, jobs + 1, 'the trading server is told once');
  assert.deepEqual(await svc.staffSetLeverage(alice.user.id, id, 100, 'req-1'), { ok: true, changed: false, from: 100, to: 100 });
  assert.equal(repo.outbox.size, jobs + 1, 'a repeat sends nothing');
  const ev = (await svc.history(alice, id))[0]!;
  assert.deepEqual([ev.action, ev.details], ['leverage', { from: 500, to: 100, by: 'staff', request: 'req-1' }], 'the account history says staff did it');
});

test('staff archive and reinstate: money or open trades stop it, the active limit holds, repeats change nothing', async () => {
  let open_ = 'Close the open trades on this account first.' as string | null;
  const guarded = new AccountsService({ repo, cipher, scrypt: FAST, realBalance: async (x) => realMoney.get(x) ?? 0n, archiveBlock: async () => open_ });
  const r = await guarded.open(alice, { kind: 'real', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, tradingPassword: TRADE_PW }); if (!r.ok) return assert.fail();
  const id = r.account.id;
  realMoney.set(id, 5n);
  assert.equal(codeOf(await guarded.staffArchive(alice.user.id, id, 'req-1')), 'has_money');
  realMoney.set(id, 0n);
  const busy = await guarded.staffArchive(alice.user.id, id, 'req-1');
  assert.equal(codeOf(busy), 'busy');
  assert.equal(!busy.ok && busy.message, 'Close the open trades on this account first.');
  assert.equal(codeOf(await guarded.archive(alice, id)), 'busy', 'the customer cannot archive it with open trades either');
  open_ = null;
  assert.equal(codeOf(await guarded.staffArchive(bob.user.id, id, 'req-1')), 'not_found', 'customer and account must match');
  assert.deepEqual(await guarded.staffArchive(alice.user.id, id, 'req-1'), { ok: true, changed: true });
  assert.deepEqual(await guarded.staffArchive(alice.user.id, id, 'req-1'), { ok: true, changed: false });
  assert.equal(codeOf(await guarded.staffSetLeverage(alice.user.id, id, 100, 'req-2')), 'archived');
  // Fill the active real slots, then reinstating is refused; free one and it works.
  const others = [];
  for (let i = 0; i < ACCOUNT_LIMITS.realActive; i++) { const o = await guarded.open(alice, { kind: 'real', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 500, tradingPassword: TRADE_PW }); if (o.ok) others.push(o.account.id); }
  assert.equal(codeOf(await guarded.staffReinstate(alice.user.id, id, 'req-3')), 'limit');
  assert.deepEqual(await guarded.staffArchive(alice.user.id, others[0], 'req-4'), { ok: true, changed: true });
  assert.deepEqual(await guarded.staffReinstate(alice.user.id, id, 'req-3'), { ok: true, changed: true });
  assert.deepEqual(await guarded.staffReinstate(alice.user.id, id, 'req-3'), { ok: true, changed: false });
});

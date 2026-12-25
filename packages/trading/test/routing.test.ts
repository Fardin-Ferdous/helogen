/**
 * A-book / B-book (platform brief Step 9): rule priority and form checks; A-book trades write their LP orders in the
 * same statement as the trade; only B-book trades count towards the house limit; the dispatcher sends LP orders once,
 * retries with growing waits, gives up after the limit, and never closes at the LP what the LP did not open; the
 * database refuses LP orders for anything but an A-book real trade, and any change to a finished one.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { pickBook, cleanRoute, scopeText, type RouteRow } from '../src/routing.ts';
import { LpDispatcher, SandboxLiquidityProvider, lpOverview, type LiquidityProvider } from '../src/lp.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const U = '0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21';

test('rules: customer, then pricing group, then symbol, then default; switched-off rules are skipped', () => {
  const m = (rows: RouteRow[]) => new Map(rows.map((r) => [r.scope, r]));
  const r = (scope: string, book: 'a' | 'b', active = true): RouteRow => ({ scope, book, active, note: '' });
  const rules = m([r('default', 'b'), r('symbol:EURUSD', 'a'), r('group:vip', 'b'), r(`user:${U}`, 'a', false)]);
  assert.equal(pickBook(rules, { userId: U, group: null, symbol: 'EURUSD' }), 'a', 'symbol rule (the customer rule is off)');
  assert.equal(pickBook(rules, { userId: U, group: 'vip', symbol: 'EURUSD' }), 'b', 'group beats symbol');
  assert.equal(pickBook(m([...rules.values(), r(`user:${U}`, 'a')]), { userId: U, group: 'vip', symbol: 'GBPUSD' }), 'a', 'customer beats all');
  assert.equal(pickBook(rules, { userId: U, group: null, symbol: 'BTCUSD' }), 'b', 'default');
  assert.equal(pickBook(new Map(), { userId: U, group: null, symbol: 'BTCUSD' }), 'b', 'no rules: the house book');
  assert.equal(scopeText('group:vip'), 'Pricing group vip');
});

test('rule form: hostile and wrong input refused', () => {
  const known = { symbols: new Set(['EURUSD']), groups: new Set(['vip']) };
  assert.deepEqual(cleanRoute({ kind: 'symbol', value: ' eurusd ', book: 'a', note: 'Hedge EUR' }, known), { scope: 'symbol:EURUSD', book: 'a', active: true, note: 'Hedge EUR' });
  assert.deepEqual(cleanRoute({ kind: 'user', value: U.toUpperCase(), book: 'b', active: 'false' }, known), { scope: `user:${U}`, book: 'b', active: false, note: '' });
  for (const [raw, msg] of [
    [{ kind: 'symbol', value: 'XXXUSD', book: 'a' }, /symbol/], [{ kind: 'symbol', value: "EURUSD'--", book: 'a' }, /symbol/],
    [{ kind: 'group', value: 'nope', book: 'a' }, /group/], [{ kind: 'user', value: 'not-an-id', book: 'a' }, /customer ID/],
    [{ kind: 'admin', value: 'x', book: 'a' }, /who/], [{ kind: 'default', book: 'c' }, /A book or B book/],
    [{ kind: 'default', book: 'a', active: 'false' }, /cannot be switched off/], [{ kind: 'default', book: 'a', note: 'x'.repeat(201) }, /200/],
  ] as const) assert.match(String(cleanRoute(raw as Record<string, unknown>, known)), msg, JSON.stringify(raw));
});

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>([['EURUSD', { bidPoints: 108_500, askPoints: 108_510, stale: false, ts: Date.now() }]]);
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: Date.now() }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map([...quotes].map(([k, v]) => [k, { ...v, ts: Date.now() }])); },
};

test('A book: LP orders written with the trade, sent once, retried, failed after the limit; house limit counts B book only', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const repo = new TradingRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 500, 'scrypt$x', 'Helogen-Test') RETURNING id`, [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '5', kind: 'real', currency: 'USD', leverage: 500, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false };
  const actor = { user, reauthOk: true, withdrawalLockedUntil: null } as MoneyActor;
  const accs = await money.accounts(actor, [{ id, number: '5', currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
  const dep = await money.startDeposit(actor, { accountId: accs.find((x) => x.tradingAccountId === id)!.id, amount: '50000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const hook = psp.finishPayment(dep.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');

  let book: 'a' | 'b' = 'a';
  // House limit 1 lot net (B book only).
  const svc = new TradingService({ repo, prices, ledger, realAllowed: async () => 'ok', routing: { bookFor: async () => book }, houseLimitCentilots: () => 100 });
  const oa = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '5', idempotencyKey: key() });
  assert.ok(oa.ok, show(oa)); if (!oa.ok) return;
  assert.equal(oa.position.book, 'a', 'A book: beyond the house limit is fine, the LP covers it');
  const lp1 = await db!.raw(`SELECT leg, side, volume_centilots, status FROM lp_orders WHERE position_id = $1`, [oa.position.id]);
  assert.deepEqual(lp1, [{ leg: 'open', side: 'buy', volume_centilots: 500, status: 'pending' }], 'written with the trade');
  book = 'b';
  const ob = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '2', idempotencyKey: key() });
  assert.ok(!ob.ok && ob.code === 'exposure', 'B book: the house limit still applies (A-book lots do not count, B-book lots do)');
  const ob2 = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '0.5', idempotencyKey: key() });
  assert.ok(ob2.ok && ob2.position.book === 'b'); if (!ob2.ok) return;
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM lp_orders WHERE position_id = $1`, [ob2.position.id]))[0]!.n, 0, 'B book: no LP order');

  // Database refusals.
  await assert.rejects(db!.raw(`INSERT INTO lp_orders (position_id, leg, symbol, side, volume_centilots) VALUES ($1, 'open', 'EURUSD', 'sell', 50)`, [ob2.position.id]), /A-book/);
  await assert.rejects(db!.raw(`INSERT INTO lp_orders (position_id, leg, symbol, side, volume_centilots) VALUES ($1, 'close', 'EURUSD', 'buy', 500)`, [oa.position.id]), /A-book/, 'a close leg must undo the trade');
  await assert.rejects(db!.raw(`UPDATE positions SET book = 'b' WHERE id = $1`, [oa.position.id]), /fixed/);
  await assert.rejects(db!.raw(`DELETE FROM lp_orders WHERE position_id = $1`, [oa.position.id]), /append-only/);

  // Sending: production refuses the sandbox; LP down → retry later; then filled once.
  let mode: 'ok' | 'reject' | 'down' = 'down';
  let sends = 0;
  const sandbox = new SandboxLiquidityProvider({ price: async (_s, side) => (side === 'buy' ? '1.08512' : '1.08498'), mode: () => mode });
  const counted: LiquidityProvider = { id: sandbox.id, label: sandbox.label, live: false, send: (o) => { sends++; return sandbox.send(o); } };
  assert.throws(() => new LpDispatcher({ query: db!.query, provider: counted, production: true, breaker: { call: (f) => f() } }), /production/);
  const lp = new LpDispatcher({ query: db!.query, provider: counted, production: false, breaker: { call: (f) => f() }, maxAttempts: 3 });
  const r1 = await lp.run(500);
  assert.ok(r1.retry >= 1, show(r1));
  const after1 = (await db!.raw(`SELECT status, attempts, last_error, next_try_at > now() AS later FROM lp_orders WHERE position_id = $1`, [oa.position.id]))[0]!;
  assert.deepEqual([after1.status, after1.attempts, after1.later], ['pending', 1, true]);
  assert.match(String(after1.last_error), /down/);
  mode = 'ok';
  await db!.raw(`UPDATE lp_orders SET next_try_at = now() WHERE position_id = $1`, [oa.position.id]);
  await lp.run(500);
  const filled = (await db!.raw(`SELECT status, fill_price, provider, lp_ref FROM lp_orders WHERE position_id = $1`, [oa.position.id]))[0]!;
  assert.deepEqual([filled.status, filled.fill_price, filled.provider], ['filled', '1.08512', 'sandbox']);
  const before = sends;
  await lp.run(500);
  assert.equal(sends, before, 'a filled order is never sent again');
  await assert.rejects(db!.raw(`UPDATE lp_orders SET fill_price = '9' WHERE position_id = $1`, [oa.position.id]), /finished/);

  // Close: the undo order is written with the close (opposite side) and filled; the customer's money is unaffected by it.
  const c = await svc.close(user.id, a, { positionId: oa.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c));
  await lp.run(500);
  const legs = await db!.raw(`SELECT leg, side, status FROM lp_orders WHERE position_id = $1 ORDER BY leg DESC`, [oa.position.id]);
  assert.deepEqual(legs, [{ leg: 'open', side: 'buy', status: 'filled' }, { leg: 'close', side: 'sell', status: 'filled' }]);

  // Rejected at the LP: the close leg is not sent (nothing to undo). And an LP that never answers ends as failed.
  book = 'a'; mode = 'reject';
  const or = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '1', idempotencyKey: key() });
  assert.ok(or.ok); if (!or.ok) return;
  await lp.run(500);
  assert.ok((await svc.close(user.id, a, { positionId: or.position.id, idempotencyKey: key() })).ok);
  const s0 = sends; await lp.run(500);
  assert.equal(sends, s0, 'no close sent for a rejected open');
  assert.deepEqual((await db!.raw(`SELECT leg, status FROM lp_orders WHERE position_id = $1 ORDER BY leg DESC`, [or.position.id])).map((x) => [x.leg, x.status]), [['open', 'rejected'], ['close', 'rejected']]);
  mode = 'down';
  const of = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', idempotencyKey: key() });
  assert.ok(of.ok); if (!of.ok) return;
  for (let i = 0; i < 3; i++) { await db!.raw(`UPDATE lp_orders SET next_try_at = now() WHERE position_id = $1 AND status = 'pending'`, [of.position.id]); await lp.run(500); }
  assert.deepEqual((await db!.raw(`SELECT status, attempts FROM lp_orders WHERE position_id = $1`, [of.position.id]))[0], { status: 'failed', attempts: 3 });
  // A close leg waits while its open leg is still pending.
  const ow = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', idempotencyKey: key() });
  assert.ok(ow.ok); if (!ow.ok) return;
  assert.ok((await svc.close(user.id, a, { positionId: ow.position.id, idempotencyKey: key() })).ok);
  await db!.raw(`UPDATE lp_orders SET next_try_at = now() + interval '1 hour' WHERE position_id = $1 AND leg = 'open'`, [ow.position.id]);
  const rw = await lp.run(500);
  assert.ok(rw.waiting >= 1);
  assert.equal((await db!.raw(`SELECT status FROM lp_orders WHERE position_id = $1 AND leg = 'close'`, [ow.position.id]))[0]!.status, 'pending');
  const o = await lpOverview(db!.query);
  assert.ok(o.filled >= 2 && o.rejected >= 2 && o.failed >= 1 && o.pending >= 2 && o.latest.length > 0);

  // Demo trades are always B book, whatever the rules say.
  await assert.rejects(db!.raw(`INSERT INTO positions (user_id, trading_account_id, account_kind, currency, symbol, side, volume_centilots, digits, contract_size, open_price_points, open_quote_ts, margin_minor, open_rate, open_key, book)
    SELECT user_id, id, 'demo', currency, 'EURUSD', 'buy', 1, 5, 100000, 1, 1, 0, '1', $2, 'a' FROM trading_accounts WHERE id = $1`, [id, `k-${key()}`]), /check|demo|position must/);
});

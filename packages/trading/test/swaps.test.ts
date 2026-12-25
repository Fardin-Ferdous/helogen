/**
 * Swap, the overnight fee (platform brief Step 5): the maths and rounding, staff input, the rollover clock, once per
 * trade per day, swap-free accounts, swap in the floating and closed result, the close guard against a rollover race,
 * and the money reaching the ledger on a real account (the ledger still reconciles).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { swapAmount, nightsOn, lastRollover, rolloverAt, cleanSwap, cleanSwapFree, SwapBook, swapSections, type SwapRate } from '../src/swaps.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import type { Spec } from '../src/contract.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const eur: Spec = { symbol: 'EURUSD', digits: 5, contract: 100_000, conversion: 'direct', minorDigits: 2, lotDivisor: 1 };
const fx: SwapRate = { longBp: -300, shortBp: 120, days: '12345', tripleDay: 3 };

test('swap maths: value at the open price × yearly rate × nights ÷ 365; charges round up, credits down', () => {
  // 1 lot EURUSD at 1.10000 = 110,000.00 USD. 3 % a year, 1 night = 904.11 cents → charge 9.05.
  assert.equal(swapAmount(eur, 'buy', 100, 110_000, fx, 1), -905n);
  assert.equal(swapAmount(eur, 'buy', 100, 110_000, fx, 3), -2_713n, 'triple night');
  // Sell side earns 1.20 % a year: 361.64 cents → credit 3.61.
  assert.equal(swapAmount(eur, 'sell', 100, 110_000, fx, 1), 361n);
  // 0.01 lot: 1,100.00 USD × 3 % ÷ 365 = 9.04 cents → charge 0.10 (rounded up: never 0 for a charge that is due).
  assert.equal(swapAmount(eur, 'buy', 1, 110_000, fx, 1), -10n);
  assert.equal(swapAmount(eur, 'buy', 100, 110_000, fx, 0), 0n, 'no rollover');
  assert.equal(swapAmount(eur, 'buy', 100, 110_000, { ...fx, longBp: 0 }, 1), 0n, 'zero rate');
  // USDJPY on a USD account: value is 100,000 USD whatever the price.
  const jpy: Spec = { symbol: 'USDJPY', digits: 3, contract: 100_000, conversion: 'divide', minorDigits: 2, lotDivisor: 1 };
  assert.equal(swapAmount(jpy, 'buy', 100, 151_000, fx, 1), -822n);
  // Cent account: 1 lot is 1/100 of a standard lot.
  assert.equal(swapAmount({ ...eur, lotDivisor: 100 }, 'buy', 100, 110_000, fx, 1), -10n);
});

test('rollover clock (22:00 UTC) and nights per weekday', () => {
  assert.deepEqual(lastRollover(Date.parse('2026-12-09T21:59:00Z')), { day: '2026-12-08', at: Date.parse('2026-12-08T22:00:00Z') });
  assert.deepEqual(lastRollover(Date.parse('2026-12-09T22:00:00Z')), { day: '2026-12-09', at: Date.parse('2026-12-09T22:00:00Z') });
  assert.equal(rolloverAt('2026-12-09'), Date.parse('2026-12-09T22:00:00Z'));
  assert.equal(nightsOn(fx, 2), 1, 'Tuesday');
  assert.equal(nightsOn(fx, 3), 3, 'Wednesday triple');
  assert.equal(nightsOn(fx, 6), 0, 'Saturday');
  assert.equal(nightsOn({ ...fx, days: '0123456', tripleDay: null }, 0), 1, 'crypto Sunday');
});

test('staff input: hostile or broken swap settings are refused', () => {
  const known = new Set(['EURUSD']);
  assert.deepEqual(cleanSwap({ scope: 'forex', long: '-3.00', short: '1.2', days: ['1', '2', '3', '4', '5'], tripleDay: '3' }, known), { scope: 'forex', long_bp: -300, short_bp: 120, days: '12345', triple_day: 3 });
  assert.deepEqual(cleanSwap({ scope: 'eurusd', long: '0', short: '-0.5', days: 'Sun Mon', tripleDay: 'none' }, known), { scope: 'EURUSD', long_bp: 0, short_bp: -50, days: '01', triple_day: null });
  const good = { scope: 'forex', long: '-3', short: '-3', days: ['1', '2'], tripleDay: '' };
  const bad: Record<string, unknown>[] = [
    { scope: 'GBPUSD' }, { scope: '' }, { long: '-100.01' }, { long: '3%' }, { long: '1e2' }, { short: '' }, { short: '--1' },
    { days: [] }, { days: ['7'] }, { days: ['Funday'] }, { tripleDay: '4' }, { tripleDay: '9' }, { scope: "forex'; DROP TABLE symbol_swaps;--" },
  ];
  for (const b of bad) assert.equal(typeof cleanSwap({ ...good, ...b }, known), 'string', JSON.stringify(b));
  const types = new Set(['standard', 'pro']);
  assert.deepEqual(cleanSwapFree({ kind: 'type', id: 'pro' }, types), { key: 'type:pro', active: true, note: '' });
  const uid = '0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21';
  assert.deepEqual(cleanSwapFree({ kind: 'user', id: uid.toUpperCase(), note: 'Islamic', active: 'false' }, types), { key: `user:${uid}`, active: false, note: 'Islamic' });
  for (const b of [{ kind: 'type', id: 'gold' }, { kind: 'user', id: 'not-a-uuid' }, { kind: 'admin', id: 'x' }, { kind: 'type', id: 'pro', note: 'x'.repeat(201) }])
    assert.equal(typeof cleanSwapFree(b, types), 'string', JSON.stringify(b));
});

test('seed rates, symbol over category, swap-free types, and edits only with an approved request', { skip: skip() }, async () => {
  const book = new SwapBook(db!.query, 0);
  assert.deepEqual(await book.rateFor('EURUSD'), { longBp: 0, shortBp: 0, days: '12345', tripleDay: 3 }, 'nobody pays until staff set rates');
  assert.deepEqual(await book.rateFor('BTCUSD'), { longBp: 0, shortBp: 0, days: '0123456', tripleDay: null });
  assert.equal(await book.rateFor('NOSUCH'), null);
  const u = '0b9e1e6c-1d2f-4c3a-9a8b-7c6d5e4f3a21';
  assert.equal(await book.isSwapFree(u, 'standard'), true);
  assert.equal(await book.isSwapFree(u, 'cent'), true);
  assert.equal(await book.isSwapFree(u, 'pro'), false);
  assert.equal(await new SwapBook().isSwapFree(u, 'pro'), true, 'no database = no swap');
  await assert.rejects(db!.raw(`UPDATE symbol_swaps SET long_bp = 100 WHERE scope = 'forex'`, []), /two-person/);
  await assert.rejects(db!.raw(`INSERT INTO swap_free (key) VALUES ('type:pro')`, []), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM swap_free WHERE key = 'type:standard'`, []), /append-only/);
  await assert.rejects(db!.raw(`INSERT INTO symbol_swaps (scope, long_bp, short_bp, days, triple_day) VALUES ('stocks', 0, 0, '12', 4)`, []), /check|two-person/i);
  const s = swapSections(book, async () => ['EURUSD'], async () => ['standard', 'pro'], async () => false);
  assert.equal(await s.symbol_swaps.clean({ scope: 'forex', long: '0.00', short: '0', days: ['1', '2', '3', '4', '5'], tripleDay: '3' }), 'Nothing changed.');
  assert.equal(await s.swap_free.clean({ kind: 'user', id: u }), 'No customer has this ID.');
  assert.equal(await s.swap_free.clean({ kind: 'type', id: 'standard', note: 'Default: no swap on Standard' }), 'Nothing changed.');
});

/* ---------------- trades ---------------- */

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const setQ = (bid: number, ask: number) => quotes.set('EURUSD', { bidPoints: bid, askPoints: ask, stale: false, ts: Date.now() });
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};
const ledger = db ? new LedgerRepo(db.query) : null;
const repo = db ? new TradingRepo(db.query) : null;
const psp = new DemoPsp(randomBytes(32).toString('hex'));
const money = db ? new MoneyService({ repo: ledger!, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } }) : null;
const rates = { async rateFor(): Promise<SwapRate | null> { return fx; } };

/** The next rollover after the real clock that falls on `weekday` (trades opened now are before it). */
function nextRolloverOn(weekday: number): number {
  for (let k = 0; k < 9; k++) {
    const at = lastRollover(Date.now() + k * 86_400_000).at;
    if (at > Date.now() && new Date(at).getUTCDay() === weekday) return at;
  }
  throw new Error('no day');
}
async function account(kind: 'real' | 'demo', swapFree = false) {
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(
    `INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
     VALUES ($1, $2, $3, 'pro', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', $4) RETURNING id`,
    [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000)), kind, kind === 'demo' ? '10000000' : null]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind, currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false, swapFree };
  const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
  return { user, a, actor };
}
const svcAt = (now: number) => new TradingService({ repo: repo!, prices, ledger, realAllowed: async () => 'ok', swaps: rates, now: () => now });
const swapRows = async (pid: string) => db!.raw(`SELECT day::text AS day, amount_minor::text AS amount, nights, reason FROM position_swaps WHERE position_id = $1 ORDER BY day`, [pid]);

test('rollover: charged once per trade per day, triple on Wednesday, in the floating and closed result', { skip: skip() }, async () => {
  setQ(110_000, 110_000);
  const { user, a } = await account('demo');
  const o = await svcAt(Date.now()).open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  const only = { tradingAccountId: a.id, userId: user.id };

  // A Tuesday rollover, seen 1 minute after it happened: 1 night.
  const tue = nextRolloverOn(2);
  assert.equal((await svcAt(tue + 60_000).rollover(async () => a, only)).charged, 1);
  assert.equal((await svcAt(tue + 120_000).rollover(async () => a, only)).charged, 0, 'the same day twice charges once');
  assert.equal(await repo!.chargeSwap({ positionId: o.position.id, day: new Date(tue).toISOString().slice(0, 10), amountMinor: -1n, nights: 1, rateBp: -300, reason: 'charged' }), false, 'direct repeat refused');
  let p = (await repo!.get(user.id, o.position.id))!;
  assert.equal(p.swapMinor, -905n);

  // A rollover the servers did not see within 2 hours is never charged late.
  const wed = nextRolloverOn(3);
  assert.equal((await svcAt(wed + 3 * 3_600_000).rollover(async () => a, only)).charged, 0, 'missed rollover skipped');
  // Seen in time: Wednesday is 3 nights.
  assert.equal((await svcAt(wed + 30 * 60_000).rollover(async () => a, only)).charged, 1);
  p = (await repo!.get(user.id, o.position.id))!;
  assert.equal(p.swapMinor, -905n - 2_713n);
  assert.deepEqual((await swapRows(p.id)).map((r) => r.nights).sort(), [1, 3]);

  // Floating result includes the swap.
  const sum = await svcAt(Date.now()).summary(user.id, a);
  assert.ok(sum.ok); if (!sum.ok) return;
  assert.equal(sum.summary.positions[0]!.profitMinor, String(-905 - 2_713), 'price unchanged: the result is the swap');

  // A close that still counts the old swap is refused by the database (a rollover raced it).
  assert.equal(await repo!.closeDemo({ positionId: p.id, userId: user.id, closeKey: key(), closePricePoints: 110_000, closeRate: '1', reason: 'client', profitMinor: 0n, swapMinor: -905n }), null);
  const before = BigInt(String((await db!.raw(`SELECT demo_balance_minor AS b FROM trading_accounts WHERE id = $1`, [a.id]))[0]!.b));
  setQ(110_100, 110_100);
  const c = await svcAt(Date.now()).close(user.id, a, { positionId: p.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c)); if (!c.ok) return;
  assert.equal(c.position.profitMinor, 10_000n - 905n - 2_713n, '+100.00 price, minus the swap');
  const after = BigInt(String((await db!.raw(`SELECT demo_balance_minor AS b FROM trading_accounts WHERE id = $1`, [a.id]))[0]!.b));
  assert.equal(after - before, c.position.profitMinor);
  // Closed trades are not charged again; the swap rows add up to the trade's swap.
  assert.equal((await svcAt(nextRolloverOn(4) + 60_000).rollover(async () => a, only)).charged, 0);
  const total = (await swapRows(p.id)).reduce((t, r) => t + BigInt(r.amount as string), 0n);
  assert.equal(total, (await repo!.get(user.id, p.id))!.swapMinor);
  await assert.rejects(db!.raw(`UPDATE position_swaps SET amount_minor = 0 WHERE position_id = $1`, [p.id]), /append-only/);
});

test('swap-free accounts and weekend days are recorded with no charge; trades opened after the rollover wait', { skip: skip() }, async () => {
  setQ(110_000, 110_000);
  const free = await account('demo', true);
  const o = await svcAt(Date.now()).open(free.user.id, free.a, { symbol: 'EURUSD', side: 'sell', volume: '2', idempotencyKey: key() });
  assert.ok(o.ok); if (!o.ok) return;
  const thu = nextRolloverOn(4);
  await svcAt(thu + 60_000).rollover(async () => free.a, { tradingAccountId: free.a.id, userId: free.user.id });
  const rows = await swapRows(o.position.id);
  assert.ok(rows.some((r) => r.day === new Date(thu).toISOString().slice(0, 10)));
  assert.ok(rows.every((r) => r.amount === '0' && r.reason === 'swap_free'), show(rows));
  assert.equal((await repo!.get(free.user.id, o.position.id))!.swapMinor, 0n);

  const plain = await account('demo');
  const o2 = await svcAt(Date.now()).open(plain.user.id, plain.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o2.ok); if (!o2.ok) return;
  const sat = nextRolloverOn(6);
  await svcAt(sat + 60_000).rollover(async () => plain.a, { tradingAccountId: plain.a.id, userId: plain.user.id });
  assert.deepEqual((await swapRows(o2.position.id)).filter((r) => r.day === new Date(sat).toISOString().slice(0, 10)).map((r) => [r.amount, r.reason]), [['0', 'no_rollover']]);
  // A rollover that happened before the trade opened does not charge it.
  const past = lastRollover(Date.now());
  await repo!.noteRollover(past.day);
  await svcAt(Date.now()).rollover(async () => plain.a, { tradingAccountId: plain.a.id, userId: plain.user.id });
  assert.equal((await swapRows(o2.position.id)).some((r) => r.day === past.day), false);
});

test('real account: the swap reaches the ledger with the trade result; the ledger reconciles', { skip: skip() }, async () => {
  setQ(110_000, 110_000);
  const { user, a, actor } = await account('real');
  const accs = await money!.accounts(actor, [{ id: a.id, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Pro' }]);
  const trading = accs.find((x) => x.tradingAccountId === a.id)!;
  const d = await money!.startDeposit(actor, { accountId: trading.id, amount: '5000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(d.ok); if (!d.ok) return;
  const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
  assert.equal(await money!.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  const o = await svcAt(Date.now()).open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  const fri = nextRolloverOn(5);
  await svcAt(fri + 60_000).rollover(async () => a, { tradingAccountId: a.id, userId: user.id });
  // Earlier test days within the 3-day look-back may also be charged: the trade's swap is the sum of its rows.
  const rows = await swapRows(o.position.id);
  assert.ok(rows.some((r) => r.day === new Date(fri).toISOString().slice(0, 10) && r.amount === '-905'), show(rows));
  const swap = (await repo!.get(user.id, o.position.id))!.swapMinor;
  assert.equal(swap, rows.reduce((t, r) => t + BigInt(r.amount as string), 0n));
  const c = await svcAt(Date.now()).close(user.id, a, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c));
  assert.equal(await ledger!.balanceOfTrading(a.id), 500_000n + swap, 'price unchanged: the balance falls by the swap');
  assert.deepEqual((await money!.reconcile()).problems, [], 'ledger reconciles');
});

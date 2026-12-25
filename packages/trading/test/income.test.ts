/**
 * Broker income (platform brief Step 6): spread against the market mid on both sides, commission and swap are booked
 * in the same statement as a real trade's close; demo trades book nothing; the report adds them up by currency and
 * symbol and checks the house result against the ledger.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { spreadValueMinor, type Spec } from '../src/contract.ts';
import { brokerIncome, incomeRange } from '../src/income.ts';
import { lastRollover, type SwapRate } from '../src/swaps.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

test('spread value against the mid: half the spread per side, truncated', () => {
  const eur: Spec = { symbol: 'EURUSD', digits: 5, contract: 100_000, conversion: 'direct', minorDigits: 2, lotDivisor: 1 };
  // Bid 1.08500, ask 1.08510: 10 points = 10.00 USD a lot; each side pays half = 5.00.
  assert.equal(spreadValueMinor(eur, 100, 108_510, 217_010, true), 500n, 'buy at the ask');
  assert.equal(spreadValueMinor(eur, 100, 108_500, 217_010, false), 500n, 'sell at the bid');
  assert.equal(spreadValueMinor(eur, 100, 108_505, 217_010, true), 0n, 'raw: dealt at the mid');
  assert.equal(spreadValueMinor(eur, 1, 108_501, 217_001, true), 0n, '0.01 lot, half a point: 0.005 truncated to 0');
  const jpy: Spec = { symbol: 'USDJPY', digits: 3, contract: 100_000, conversion: 'divide', minorDigits: 2, lotDivisor: 1 };
  // 151.230 / 151.250: 20 points = 2,000 JPY a lot; half = 1,000 JPY ÷ 151.250 = 6.61 USD.
  assert.equal(spreadValueMinor(jpy, 100, 151_250, 302_480, true), 661n);
});

test('period input: bad, reversed or huge ranges fall back safely', () => {
  const now = Date.parse('2026-12-09T10:00:00Z');
  const d = (x: { from: Date; to: Date }) => [x.from.toISOString().slice(0, 10), x.to.toISOString().slice(0, 10)];
  assert.deepEqual(d(incomeRange(undefined, undefined, now)), ['2026-11-10', '2026-12-10'], 'last 30 days, today included');
  assert.deepEqual(d(incomeRange('2026-12-01', '2026-12-05', now)), ['2026-12-01', '2026-12-06']);
  assert.deepEqual(d(incomeRange('2026-12-05', '2026-12-01', now)), ['2026-12-01', '2026-12-02'], 'reversed: one day');
  assert.deepEqual(d(incomeRange("2026-12-01'; DROP TABLE positions;--", 'x', now)), ['2026-11-10', '2026-12-10']);
  assert.deepEqual(d(incomeRange('2000-01-01', '2026-12-09', now)), ['2025-11-05', '2026-12-10'], 'at most 400 days');
  assert.deepEqual(d(incomeRange('2026-12-01', '2027-06-01', now)), ['2026-12-01', '2026-12-10'], 'never past tomorrow');
});

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const setQ = (bid: number, ask: number) => quotes.set('EURUSD', { bidPoints: bid, askPoints: ask, stale: false, ts: Date.now() });
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};
const fx: SwapRate = { longBp: -365, shortBp: -365, days: '0123456', tripleDay: null };

test('real trade: spread, commission and swap booked at close; report matches the ledger; demo books nothing', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const repo = new TradingRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const started = new Date(Date.now() - 1_000);
  const mk = async (kind: 'real' | 'demo') => {
    const user = await newUser(db!.raw);
    const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
      VALUES ($1, $2, $3, 'raw', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', $4) RETURNING id`, [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000)), kind, kind === 'demo' ? '10000000' : null]))[0]!.id);
    const a: TradeAccount = { id, userId: user.id, number: '1', kind, currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false, commissionPerLotMinor: 350 };
    return { user, a, actor: { user, reauthOk: true, withdrawalLockedUntil: null } as MoneyActor };
  };
  const real = await mk('real');
  const accs = await money.accounts(real.actor, [{ id: real.a.id, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Raw' }]);
  const d = await money.startDeposit(real.actor, { accountId: accs.find((x) => x.tradingAccountId === real.a.id)!.id, amount: '5000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(d.ok); if (!d.ok) return;
  const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');

  // Rollover clock just after the next 22:00 UTC, so the swap stub charges one night.
  const next = lastRollover(Date.now() + 86_400_000).at;
  const svc = new TradingService({ repo, prices, ledger, realAllowed: async () => 'ok', swaps: { rateFor: async () => fx }, now: () => next + 60_000 });
  setQ(108_500, 108_510);
  const o = await svc.open(real.user.id, real.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  assert.equal(o.position.spreadOpenMinor, 500n, 'paid 5.00 opening at the ask');
  await svc.rollover(async () => real.a, { tradingAccountId: real.a.id, userId: real.user.id });
  // 108,510.00 USD × 3.65 % ÷ 365 = 10.851 → 10.86 charged.
  assert.equal((await repo.get(real.user.id, o.position.id))!.swapMinor, -1_086n);
  setQ(108_600, 108_620);
  const c = await svc.close(real.user.id, real.a, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c)); if (!c.ok) return;
  assert.equal(c.position.spreadCloseMinor, 1_000n, 'paid 10.00 closing at the bid (20-point spread)');
  const rows = await db!.raw(`SELECT kind, amount_minor::text AS a FROM broker_income WHERE position_id = $1 ORDER BY kind`, [o.position.id]);
  assert.deepEqual(rows.map((r) => [r.kind, r.a]), [['commission', '700'], ['spread', '1500'], ['swap', '1086']]);
  // Gross 90 points = +90.00; minus commission 7.00, swap 10.86 → +72.14 to the customer.
  assert.equal(c.position.profitMinor, 9_000n - 700n - 1_086n);
  await assert.rejects(db!.raw(`UPDATE broker_income SET amount_minor = 1 WHERE position_id = $1`, [o.position.id]), /append-only/);
  await assert.rejects(db!.raw(`DELETE FROM broker_income WHERE position_id = $1`, [o.position.id]), /append-only/);

  // A demo trade books no income.
  const demo = await mk('demo');
  const od = await svc.open(demo.user.id, demo.a, { symbol: 'EURUSD', side: 'sell', volume: '2', idempotencyKey: key() });
  assert.ok(od.ok); if (!od.ok) return;
  assert.ok((await svc.close(demo.user.id, demo.a, { positionId: od.position.id, idempotencyKey: key() })).ok);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM broker_income WHERE position_id = $1`, [od.position.id]))[0]!.n, 0);

  const r = await brokerIncome(db!.query, started, new Date(Date.now() + 60_000));
  const usd = r.totals.find((t) => t.currency === 'USD')!;
  assert.ok(usd.trades >= 1);
  const mine = r.bySymbol.find((l) => l.symbol === 'EURUSD')!;
  assert.ok(mine.spreadMinor >= 1_500n && mine.commissionMinor >= 700n && mine.swapMinor >= 1_086n);
  assert.equal(usd.incomeMinor, usd.spreadMinor + usd.commissionMinor + usd.swapMinor);
  assert.equal(usd.matches, true, show(usd));
  assert.equal(usd.ledgerHouseMinor, usd.houseResultMinor);
  // Nothing in an empty past period.
  assert.deepEqual((await brokerIncome(db!.query, new Date('2025-01-01'), new Date('2025-01-02'))).totals, []);
});

/**
 * Income and risk (Step 24): real trades through the trading service (one winner, one loser, one left open, one demo),
 * and the report's sums, per-day lines and open-risk shares must match.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { TradingRepo } from '../../trading/src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../../trading/src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';
import { cleanRange } from '../src/range.ts';
import { incomeRisk } from '../src/income-risk.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const setQ = (bid: number, ask: number) => quotes.set('EURUSD', { bidPoints: bid, askPoints: ask, stale: false, ts: Date.now() });
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

test('income and risk on PostgreSQL', { skip: skip() }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const range = cleanRange({ from: today, to: today });
  const before = await incomeRisk(db!.query, range);
  const was = before.lines.find((l) => l.currency === 'USD');

  const ledger = new LedgerRepo(db!.query);
  const repo = new TradingRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const mk = async (kind: 'real' | 'demo') => {
    const user = await newUser(db!.raw);
    const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
      VALUES ($1, $2, $3, 'raw', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', $4) RETURNING id`, [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000)), kind, kind === 'demo' ? '10000000' : null]))[0]!.id);
    const a: TradeAccount = { id, userId: user.id, number: '1', kind, currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false, commissionPerLotMinor: 350 };
    const actor = { user, reauthOk: true, withdrawalLockedUntil: null } as MoneyActor;
    if (kind === 'real') {
      const accs = await money.accounts(actor, [{ id, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Raw' }]);
      const d = await money.startDeposit(actor, { accountId: accs.find((x) => x.tradingAccountId === id)!.id, amount: '5000', method: 'demo_bank', idempotencyKey: key() });
      assert.ok(d.ok); if (!d.ok) throw new Error('deposit');
      const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
      assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
    }
    return { user, a };
  };
  const svc = new TradingService({ repo, prices, ledger, realAllowed: async () => 'ok' });
  const win = await mk('real'), lose = await mk('real'), hold = await mk('real'), demo = await mk('demo');

  // Winner: buy 1 lot at 1.08510, close at 1.08600 (bid). Loser: buy 1 lot at 1.08620, close at 1.08500.
  setQ(108_500, 108_510);
  const o1 = await svc.open(win.user.id, win.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o1.ok, show(o1)); if (!o1.ok) return;
  setQ(108_600, 108_620);
  const c1 = await svc.close(win.user.id, win.a, { positionId: o1.position.id, idempotencyKey: key() });
  assert.ok(c1.ok, show(c1)); if (!c1.ok) return;
  const o2 = await svc.open(lose.user.id, lose.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o2.ok, show(o2)); if (!o2.ok) return;
  setQ(108_500, 108_510);
  const c2 = await svc.close(lose.user.id, lose.a, { positionId: o2.position.id, idempotencyKey: key() });
  assert.ok(c2.ok, show(c2)); if (!c2.ok) return;
  // Left open: 0.30 lots sold, and 0.10 bought by the winner's account; demo trades are never counted.
  assert.ok((await svc.open(hold.user.id, hold.a, { symbol: 'EURUSD', side: 'sell', volume: '0.3', idempotencyKey: key() })).ok);
  assert.ok((await svc.open(win.user.id, win.a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', idempotencyKey: key() })).ok);
  assert.ok((await svc.open(demo.user.id, demo.a, { symbol: 'EURUSD', side: 'buy', volume: '5', idempotencyKey: key() })).ok);

  const r = await incomeRisk(db!.query, range);
  const usd = r.lines.find((l) => l.currency === 'USD')!;
  const minus = (k: 'trades' | 'centilots' | 'winners' | 'losers') => (usd[k] as number) - ((was?.[k] as number | undefined) ?? 0);
  const minusB = (k: 'spreadMinor' | 'commissionMinor' | 'customerResultMinor' | 'tradingIncomeMinor') => (usd[k] as bigint) - ((was?.[k] as bigint | undefined) ?? 0n);
  assert.equal(minus('trades'), 2);
  assert.equal(minus('centilots'), 200);
  assert.equal(minus('winners'), 1);
  assert.equal(minus('losers'), 1);
  const cust = c1.position.profitMinor! + c2.position.profitMinor!;
  assert.equal(minusB('customerResultMinor'), cust);
  assert.equal(minusB('commissionMinor'), 1_400n, '3.50 a side, two round trips');
  assert.ok(minusB('spreadMinor') > 0n);
  assert.equal(usd.houseResultMinor, -usd.customerResultMinor);
  assert.equal(usd.tradingIncomeMinor, usd.spreadMinor + usd.commissionMinor + usd.swapMinor);
  assert.equal(usd.netMinor, usd.houseResultMinor + usd.withdrawalFeesMinor - usd.partnerCostMinor, show(usd));
  const day = r.days.filter((x) => x.day === today && x.currency === 'USD');
  assert.equal(day.length, 1);
  assert.equal(day[0]!.houseResultMinor, usd.houseResultMinor, 'one day: the day line is the total');
  assert.equal(day[0]!.tradingIncomeMinor, usd.tradingIncomeMinor);

  // Risk now: real B-book only, demo left out.
  const eur = r.risk.symbols.find((s) => s.symbol === 'EURUSD')!;
  const eur0 = before.risk.symbols.find((s) => s.symbol === 'EURUSD');
  assert.equal(eur.sellCentilots - (eur0?.sellCentilots ?? 0), 30);
  assert.equal(eur.buyCentilots - (eur0?.buyCentilots ?? 0), 10);
  assert.equal(eur.netCentilots, eur.buyCentilots - eur.sellCentilots);
  if (!before.risk.bBookCentilots) {
    assert.equal(r.risk.bBookCentilots, 40);
    assert.equal(r.risk.openAccounts, 2);
    assert.equal(r.risk.largestShareBp, 7_500, 'the 0.30 lot account holds 75 %');
    assert.equal(r.risk.top5ShareBp, 10_000);
  }

  // A past range is empty.
  const past = await incomeRisk(db!.query, cleanRange({ from: '2025-01-01', to: '2025-01-02' }));
  assert.deepEqual(past.lines, []);
  assert.deepEqual(past.days, []);
});

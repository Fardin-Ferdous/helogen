/**
 * Step 14: free margin. Money may leave a trading account with open trades only while what is left, minus any
 * floating loss, still covers the margin of those trades (floating profit is not counted). Checked by the server at
 * live prices in one statement under the account row lock, and again by the database for the margin part (0038).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, MONEY_MESSAGES, type MoneyActor } from '@helogen/money';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const SYMBOLS: SymbolInfo[] = [{ symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', category: 'forex', digits: 3, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const setQ = (s: string, bid: number, ask: number, stale = false) => quotes.set(s, { bidPoints: bid, askPoints: ask, stale, ts: Date.now() });
const prices = {
  async tradeCheck(symbol: string): Promise<PriceCheck> {
    const q = quotes.get(symbol);
    const s = SYMBOLS.find((x) => x.symbol === symbol);
    if (!s) return { ok: false, reason: 'unknown', message: 'This symbol is not offered.' };
    if (!q || q.stale) return { ok: false, reason: 'stale', message: 'Prices are delayed.' };
    return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: s.digits, ts: q.ts };
  },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

const ledger = db ? new LedgerRepo(db.query) : null;
const repo = db ? new TradingRepo(db.query) : null;
const svc = db ? new TradingService({ repo: repo!, prices, ledger, realAllowed: async () => 'ok' }) : null;
const psp = new DemoPsp(randomBytes(32).toString('hex'));
const byId = new Map<string, TradeAccount>();
const controls = { paused: async () => false, flag: () => false };
// The app's wiring: the owner's real account, valued at live prices.
const money = db ? new MoneyService({ repo: ledger!, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n },
  openTrades: async (userId, tid) => { const a = byId.get(tid); return a && a.userId === userId ? svc!.openValue(a) : null; } }) : null;
// Without a valuer: the rule before Step 14 (money stays until the trades close).
const plain = db ? new MoneyService({ repo: ledger!, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n } }) : null;

async function realAccount() {
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(
    `INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
     VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test') RETURNING id`,
    [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind: 'real', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false };
  byId.set(id, a);
  const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
  const accs = await money!.accounts(actor, [{ id, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
  const trading = accs.find((x) => x.tradingAccountId === id)!;
  const d = await money!.startDeposit(actor, { accountId: trading.id, amount: '1000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(d.ok, show(d)); if (!d.ok) throw new Error('deposit');
  const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
  assert.equal(await money!.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  const wallet = (await money!.accounts(actor, [])).find((x) => x.kind === 'wallet')!;
  return { user, a, actor, trading, wallet };
}
const bal = (tid: string) => ledger!.balanceOfTrading(tid);
const code = (r: { ok: boolean; code?: string }) => (r.ok ? 'ok' : r.code);

test('free margin: only what open trades do not need may leave; losses count, profits do not; stale prices refuse', { skip: skip() }, async () => {
  setQ('USDJPY', 150_000, 150_003);
  const { user, a, actor, trading, wallet } = await realAccount();
  const o = await svc!.open(user.id, a, { symbol: 'USDJPY', side: 'buy', volume: '0.1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  assert.equal(o.position.marginMinor, 10_000n, '0.1 lot USDJPY at 1:100 = 100.00 USD margin');

  // Without a valuer nothing leaves (the rule before Step 14).
  assert.equal(code(await plain!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '1', idempotencyKey: key() })), 'open_trades');

  // 1,000 balance, 100 margin, a tiny spread loss: 900 is too much, 850 is fine.
  const big = await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '900', idempotencyKey: key() });
  assert.equal(code(big), 'free_margin');
  assert.ok(!big.ok && big.message === MONEY_MESSAGES.freeMargin);
  const t1 = await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '850', idempotencyKey: key() });
  assert.ok(t1.ok, show(t1));
  assert.equal(await bal(a.id), 15_000n);

  // A floating profit (+1 JPY on 0.1 lot = 10,000 JPY, about 66 USD) is not counted: 150 - 100 = 50 free at most.
  setQ('USDJPY', 151_000, 151_003);
  const v = await svc!.openValue(a);
  assert.ok(v.priced && v.floatingMinor > 0n, show(v));
  assert.equal(code(await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '51', idempotencyKey: key() })), 'free_margin');
  // A floating loss counts: at 149.900 the trade is down about 6.9 USD (about 43 free), so 45 is too much.
  setQ('USDJPY', 149_900, 149_903);
  const lv = await svc!.openValue(a);
  assert.ok(lv.floatingMinor < -600n && lv.floatingMinor > -800n, show(lv));
  assert.equal(code(await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '45', idempotencyKey: key() })), 'free_margin');
  assert.equal((await ledger!.freeMargin(user.id, trading.id, lv.floatingMinor))! < 4_500n, true);

  // Withdrawals follow the same rule (the hold comes out of free margin).
  const routes = await money!.withdrawalRoutes(actor);
  const route = routes.find((r) => r.method === 'demo_bank')!.route;
  assert.equal(code(await money!.requestWithdrawal(actor, { accountId: trading.id, amount: '45', route, idempotencyKey: key() })), 'free_margin');
  const w = await money!.requestWithdrawal(actor, { accountId: trading.id, amount: '20', route, idempotencyKey: key() });
  assert.ok(w.ok, show(w));
  assert.equal(await bal(a.id), 13_000n);
  // A stale price: the trade cannot be valued, so nothing leaves.
  setQ('USDJPY', 149_900, 149_903, true);
  assert.equal(code(await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '10', idempotencyKey: key() })), 'margin_price');
  setQ('USDJPY', 149_900, 149_903);
  // The trade closes: everything left may go.
  const c = await svc!.close(user.id, a, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c));
  const left = await bal(a.id);
  const all = await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: (Number(left) / 100).toFixed(2), idempotencyKey: key() });
  assert.ok(all.ok, show(all));
  assert.equal(await bal(a.id), 0n);
  assert.deepEqual((await ledger!.reconcile()).problems, []);
});

test('free margin abuse: changed trades, two requests at once, and direct database inserts', { skip: skip() }, async () => {
  setQ('USDJPY', 150_000, 150_003);
  const { user, a, actor, trading, wallet } = await realAccount();
  const o = await svc!.open(user.id, a, { symbol: 'USDJPY', side: 'buy', volume: '0.1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;

  // A statement given a different set of open trades than the database has writes nothing ('changed': value again).
  assert.equal(await ledger!.transfer({ userId: user.id, fromId: trading.id, toId: wallet.id, amountMinor: 100n, idempotencyKey: `x-${key()}`, margin: { openIds: [], floatingMinor: 0n } }), 'changed');
  // A made-up floating profit does not help: profits are never counted.
  assert.equal(await ledger!.transfer({ userId: user.id, fromId: trading.id, toId: wallet.id, amountMinor: 95_000n, idempotencyKey: `x-${key()}`, margin: { openIds: [o.position.id], floatingMinor: 1_000_000n } }), 'margin');

  // Two transfers at the same moment, each fitting alone (2 × 500 of ~900 free): exactly one goes through.
  const both = await Promise.all([0, 1].map(() => money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '500', idempotencyKey: key() })));
  assert.equal(both.filter((r) => r.ok).length, 1, show(both));
  assert.equal(both.filter((r) => !r.ok && r.code === 'free_margin').length, 1, show(both));
  assert.equal(await bal(a.id), 50_000n);

  // The database alone: a transfer or withdrawal that leaves less than the open trades' margin is refused.
  await assert.rejects(db!.raw(`INSERT INTO transfers (user_id, from_account_id, to_account_id, amount_minor, currency, idempotency_key) VALUES ($1::uuid, $2::uuid, $3::uuid, 45000, 'USD', $4)`,
    [user.id, trading.id, wallet.id, `evil-${key()}`]), /free_margin_short/);
  await ledger!.ensureHold('USD', user.id);
  await assert.rejects(db!.raw(
    `INSERT INTO withdrawals (user_id, account_id, hold_account_id, amount_minor, currency, provider, method, route, approvals_needed, idempotency_key, kyc_level, usd_minor, limit_rate_micro_usd, fee_minor, fee_scope)
     SELECT $1::uuid, $2::uuid, h.id, 45000, 'USD', 'demo', 'demo_bank', 'r', 1, $3, 'full', 45000, 10000, 0, 'default:USD' FROM ledger_accounts h WHERE h.code = 'hold:USD:' || $1::uuid::text`,
    [user.id, trading.id, `evil-${key()}`]), /free_margin_short/);
  // Within the margin the database lets it through (its own check is only the margin part).
  assert.equal(await bal(a.id), 50_000n, 'nothing moved');
  assert.deepEqual((await ledger!.reconcile()).problems, []);
});

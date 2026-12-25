/**
 * Web terminal trades on a real PostgreSQL database: demo and real accounts, server prices only, margin, stop loss,
 * take profit, stop-out, the ledger, idempotency, races, and direct database attacks.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser, pool } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

// Server prices the test controls (stand-in for MarketFeed).
const SYMBOLS: SymbolInfo[] = [
  { symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' },
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', category: 'crypto', digits: 2, trade: 'open' },
  { symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', category: 'forex', digits: 3, trade: 'open' },
];
const quotes = new Map<string, LiveQuote>();
const setQ = (s: string, bid: number, ask: number, stale = false) => quotes.set(s, { bidPoints: bid, askPoints: ask, stale, ts: Date.now() });
let paused = false;
const prices = {
  async tradeCheck(symbol: string, intent: 'open' | 'close'): Promise<PriceCheck> {
    const q = quotes.get(symbol);
    const s = SYMBOLS.find((x) => x.symbol === symbol);
    if (!s) return { ok: false, reason: 'unknown', message: 'This symbol is not offered.' };
    if (paused) return { ok: false, reason: 'market_paused', message: 'Trading is paused for now. Please try again later.' };
    if (s.trade === 'close_only' && intent === 'open') return { ok: false, reason: 'close_only', message: 'close only' };
    if (!q || q.stale) return { ok: false, reason: 'stale', message: 'Prices are delayed.' };
    return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: s.digits, ts: q.ts };
  },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

let realState: 'ok' | 'locked' | 'off' = 'ok';
const ledger = db ? new LedgerRepo(db.query) : null;
const repo = db ? new TradingRepo(db.query) : null;
const svc = db ? new TradingService({ repo: repo!, prices, ledger, realAllowed: async () => realState }) : null;
const psp = new DemoPsp(randomBytes(32).toString('hex'));
const money = db ? new MoneyService({ repo: ledger!, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } }) : null;

async function account(kind: 'real' | 'demo', opts: { demoUnits?: number; leverage?: number; currency?: string; spreadPercent?: number; commissionPerLotMinor?: number; cent?: boolean } = {}) {
  const user = await newUser(db!.raw);
  const currency = opts.currency ?? 'USD';
  const id = String((await db!.raw(
    `INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
     VALUES ($1, $2, $3, 'standard', 'mt5', $4, $5, 'scrypt$x', 'Helogen-Test', $6) RETURNING id`,
    [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000)), kind, currency, opts.leverage ?? 100,
      kind === 'demo' ? String(BigInt(opts.demoUnits ?? 10_000) * 100n) : null]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind, currency, leverage: opts.leverage ?? 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: opts.cent ?? false, spreadPercent: opts.spreadPercent, commissionPerLotMinor: opts.commissionPerLotMinor };
  const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
  return { user, a, actor };
}
async function fundReal(actor: MoneyActor, tid: string, amount: string) {
  const accs = await money!.accounts(actor, [{ id: tid, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
  const trading = accs.find((x) => x.tradingAccountId === tid)!;
  const d = await money!.startDeposit(actor, { accountId: trading.id, amount, method: 'demo_bank', idempotencyKey: key() });
  assert.ok(d.ok);
  if (!d.ok) throw new Error('deposit');
  const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
  assert.equal(await money!.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');
  return trading;
}
const demoBalance = async (id: string) => BigInt(String((await db!.raw(`SELECT demo_balance_minor AS b FROM trading_accounts WHERE id = $1`, [id]))[0]!.b));

test('account types: raw spread trades at the mid, commission both sides, cent lots are 1/100', { skip: skip() }, async () => {
  // Raw-like type: 0 % of the market spread, 3.50 per lot per side.
  setQ('EURUSD', 108_500, 108_510);
  const raw = await account('demo', { spreadPercent: 0, commissionPerLotMinor: 350 });
  const o = await svc!.open(raw.user.id, raw.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o));
  if (!o.ok) return;
  assert.equal(o.position.openPricePoints, 108_505, 'bought at the mid, not the ask');
  const s1 = await svc!.summary(raw.user.id, raw.a);
  assert.ok(s1.ok && s1.summary.positions[0]!.profitMinor === '-700', 'floating result shows the round-turn commission');
  setQ('EURUSD', 108_600, 108_610);
  assert.ok((await svc!.close(raw.user.id, raw.a, { positionId: o.position.id, idempotencyKey: key() })).ok);
  // +100 points on 1 lot = +100.00, minus 2 × 3.50.
  assert.equal(await demoBalance(raw.a.id), 1_000_000n + 10_000n - 700n);

  // Wider type: 200 % of the spread; buys higher, sells lower than the market.
  setQ('EURUSD', 108_500, 108_510);
  const wide = await account('demo', { spreadPercent: 200 });
  const w = await svc!.open(wide.user.id, wide.a, { symbol: 'EURUSD', side: 'sell', volume: '0.1', idempotencyKey: key() });
  assert.ok(w.ok && w.position.openPricePoints === 108_495, show(w));

  // Cent: 1 lot = 0.01 standard lot, money stays in the ledger currency.
  const cent = await account('demo', { cent: true });
  const c = await svc!.open(cent.user.id, cent.a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(c.ok, show(c));
  if (!c.ok) return;
  assert.equal(c.position.marginMinor, 1_086n, '1 cent lot at 1:100 = 10.86, not 1,085.10');
  setQ('EURUSD', 108_610, 108_620);
  assert.ok((await svc!.close(cent.user.id, cent.a, { positionId: c.position.id, idempotencyKey: key() })).ok);
  assert.equal(await demoBalance(cent.a.id), 1_000_000n + 100n, '+100 points on 1 cent lot = +1.00');
});

test('demo: buy at the ask, value at the bid, close once, history row', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo');
  const k = key();
  const r1 = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: k });
  assert.ok(r1.ok, show(r1));
  if (!r1.ok) return;
  assert.equal(r1.position.openPricePoints, 108_502, 'buy at the ask, from the server');
  assert.equal(r1.position.marginMinor, 108_502n, '1 lot at 1.08502, 1:100 = 1,085.02');
  const again = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: k });
  assert.ok(again.ok && again.position.id === r1.position.id && !again.created, 'same key = same trade');

  setQ('EURUSD', 108_602, 108_604);
  const s = await svc!.summary(user.id, a);
  assert.ok(s.ok);
  if (!s.ok) return;
  assert.equal(s.summary.positions.length, 1);
  assert.equal(s.summary.positions[0]!.profitMinor, '10000', '+100 points on 1 lot = +100.00');
  assert.equal(s.summary.equityMinor, String(1_000_000n + 10_000n));

  const ck = key();
  const c1 = await svc!.close(user.id, a, { positionId: r1.position.id, idempotencyKey: ck });
  assert.ok(c1.ok, show(c1));
  const c2 = await svc!.close(user.id, a, { positionId: r1.position.id, idempotencyKey: ck });
  assert.ok(c2.ok, 'same close key again: same answer');
  const c3 = await svc!.close(user.id, a, { positionId: r1.position.id, idempotencyKey: key() });
  assert.equal(c3.ok, false, 'a closed trade cannot close again');
  assert.equal(await demoBalance(a.id), 1_010_000n, 'paid once');
  const deals = await db!.raw(`SELECT source, profit_minor FROM trade_deals WHERE trading_account_id = $1`, [a.id]);
  assert.equal(deals.length, 1);
  assert.equal(deals[0]!.source, 'helogen');
  assert.equal(String(deals[0]!.profit_minor), '10000');
  const hist = await svc!.closedTrades(user.id, a);
  assert.ok(hist.ok && hist.trades.length === 1 && hist.trades[0]!.reason === 'client');
});

test('refusals: hostile input, margin, symbol, currency, paused market, stale price', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  setQ('BTCUSD', 4_646_845, 4_647_000);
  const { user, a } = await account('demo', { demoUnits: 100 });
  const bad = async (raw: Record<string, unknown>) => { const r = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', idempotencyKey: key(), ...raw }); return r.ok ? 'ok' : r.code; };
  assert.equal(await bad({ side: 'hold' }), 'side');
  assert.equal(await bad({ volume: '0.001' }), 'volume');
  assert.equal(await bad({ volume: '-1' }), 'volume');
  assert.equal(await bad({ volume: 1 }), 'volume', 'numbers from JSON are not accepted');
  assert.equal(await bad({ symbol: 'FAKEUSD' }), 'symbol');
  assert.equal(await bad({ symbol: { $ne: 1 } }), 'symbol');
  assert.equal(await bad({ idempotencyKey: '../../x' }), 'busy');
  assert.equal(await bad({ stopLoss: '1.085029' }), 'price', 'more decimals than the symbol');
  assert.equal(await bad({ stopLoss: '1.09' }), 'sl', 'buy stop loss above the price');
  assert.equal(await bad({ takeProfit: '1.08' }), 'tp');
  assert.equal(await bad({ volume: '1' }), 'margin', '1 lot needs 1,085 of margin, the account has 100');
  assert.equal(await bad({ price: '0.00001' }), 'ok', 'a price from the browser is ignored');
  const gbp = await account('demo', { currency: 'GBP' });
  const r = await svc!.open(gbp.user.id, gbp.a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', idempotencyKey: key() });
  assert.equal(r.ok ? 'ok' : r.code, 'currency', 'no cross rate: refused, not guessed');
  paused = true;
  assert.equal(await bad({}), 'market');
  paused = false;
  setQ('EURUSD', 108_500, 108_502, true);
  assert.equal(await bad({}), 'market', 'stale price: no trade');
  setQ('EURUSD', 108_500, 108_502);
});

test('ownership: another customer cannot see, change or close a trade', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const owner = await account('demo');
  const thief = await account('demo');
  const r = await svc!.open(owner.user.id, owner.a, { symbol: 'EURUSD', side: 'sell', volume: '0.1', idempotencyKey: key() });
  assert.ok(r.ok);
  if (!r.ok) return;
  // The thief passes the owner's account (the app would never resolve it, but the service checks too).
  assert.equal((await svc!.summary(thief.user.id, owner.a)).ok, false);
  assert.equal((await svc!.close(thief.user.id, owner.a, { positionId: r.position.id, idempotencyKey: key() })).ok, false);
  assert.equal((await svc!.close(thief.user.id, thief.a, { positionId: r.position.id, idempotencyKey: key() })).ok, false, 'own account, someone else\'s trade');
  assert.equal((await svc!.modify(thief.user.id, thief.a, { positionId: r.position.id, stopLoss: '1.2' })).ok, false);
  assert.equal((await svc!.open(thief.user.id, owner.a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', idempotencyKey: key() })).ok, false);
  assert.equal(await repo!.get(thief.user.id, r.position.id), null);
  assert.equal((await repo!.openPositions(owner.user.id, owner.a.id)).length, 1, 'still open');
});

test('stop loss and take profit close on the server; sell side', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo');
  const tp = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '0.1', takeProfit: '1.08400', idempotencyKey: key() });
  const sl = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', stopLoss: '1.08300', idempotencyKey: key() });
  assert.ok(tp.ok && sl.ok, show([tp, sl]));
  const m = sl.ok ? await svc!.modify(user.id, a, { positionId: sl.position.id, stopLoss: '1.08400', takeProfit: '' }) : null;
  assert.ok(m?.ok, 'stop loss moved');
  const byId = new Map([[a.id, a]]);
  assert.equal((await svc!.sweep(async (id) => byId.get(id) ?? null, { tradingAccountId: a.id, userId: user.id })).closed, 0, 'nothing reached yet');
  setQ('EURUSD', 108_390, 108_398); // sell closes at the ask 1.08398 ≤ 1.08400; buy closes at the bid 1.08390 ≤ 1.08400
  assert.equal((await svc!.sweep(async (id) => byId.get(id) ?? null, { tradingAccountId: a.id, userId: user.id })).closed, 2);
  const hist = await svc!.closedTrades(user.id, a);
  assert.ok(hist.ok);
  if (!hist.ok) return;
  const reasons = hist.trades.map((t) => t.reason).sort();
  assert.deepEqual(reasons, ['stop_loss', 'take_profit']);
  // sell 0.1 lot from 1.08500 to 1.08398 = +102 points × 0.1 lot = +10.20; buy 0.1 from 1.08502 to 1.08390 = −11.20
  assert.equal(await demoBalance(a.id), 1_000_000n + 1_020n - 1_120n);
});

test('stop-out: the biggest loser closes first, demo balance never below zero', { skip: skip() }, async () => {
  setQ('BTCUSD', 4_000_000, 4_000_100);
  const { user, a } = await account('demo', { demoUnits: 500 });
  const r = await svc!.open(user.id, a, { symbol: 'BTCUSD', side: 'buy', volume: '1', idempotencyKey: key() }); // margin 400.01
  assert.ok(r.ok, show(r));
  setQ('BTCUSD', 3_000_000, 3_000_100); // −10,001 on 1 BTC: far beyond the 500 balance
  const byId = new Map([[a.id, a]]);
  assert.equal((await svc!.sweep(async (id) => byId.get(id) ?? null)).closed >= 1, true);
  assert.equal((await repo!.openPositions(user.id, a.id)).length, 0);
  assert.equal(await demoBalance(a.id), 0n, 'loss capped at the balance (negative balance protection)');
  const h = await svc!.closedTrades(user.id, a);
  assert.ok(h.ok && h.trades[0]!.reason === 'stop_out' && h.trades[0]!.profitMinor === '-50000');
});

test('real account: NID gate, ledger moves both ways, loss capped, money stays behind open trades', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  setQ('USDJPY', 151_230, 151_233);
  const { user, a, actor } = await account('real');
  realState = 'locked';
  assert.equal((await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', idempotencyKey: key() })).ok, false, 'NID not approved');
  realState = 'off';
  const off = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', idempotencyKey: key() });
  assert.equal(off.ok ? 'ok' : off.code, 'realOff');
  realState = 'ok';
  const trading = await fundReal(actor, a.id, '1000');
  const win = await svc!.open(user.id, a, { symbol: 'USDJPY', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(win.ok, show(win));
  if (!win.ok) return;
  assert.equal(win.position.marginMinor, 100_000n, 'USDJPY 1 lot at 1:100 = 1,000.00 USD margin');

  // Money behind an open trade cannot leave the account.
  const wallet = (await money!.accounts(actor, [])).find((x) => x.kind === 'wallet')!;
  const t = await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '1', idempotencyKey: key() });
  assert.equal(t.ok ? 'ok' : t.code, 'open_trades');
  await assert.rejects(db!.raw(`UPDATE trading_accounts SET status = 'archived', archived_at = now() WHERE id = $1 RETURNING id`, [a.id]), /open trades/);

  setQ('USDJPY', 151_330, 151_333);
  const c = await svc!.close(user.id, a, { positionId: win.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c));
  assert.equal(await ledger!.balanceOfTrading(a.id), 100_000n + 6_409n, '+64.09 USD: bought at the ask 151.233, sold at the bid 151.330 = 9,700 JPY ÷ 151.330');
  const closed = await repo!.get(user.id, win.position.id);
  assert.equal(closed!.closeRate, '151.330', 'the rate used is saved');

  // A loss bigger than the balance: the house takes the rest (balance stops at 0).
  setQ('BTCUSD', 4_000_000, 4_000_100);
  const lose = await svc!.open(user.id, a, { symbol: 'BTCUSD', side: 'buy', volume: '2.5', idempotencyKey: key() });
  assert.ok(lose.ok, show(lose));
  if (!lose.ok) return;
  setQ('BTCUSD', 3_000_000, 3_000_100);
  const lc = await svc!.close(user.id, a, { positionId: lose.position.id, idempotencyKey: key() });
  assert.ok(lc.ok);
  assert.equal(await ledger!.balanceOfTrading(a.id), 0n);
  assert.deepEqual((await money!.reconcile()).problems, [], 'ledger reconciles');
  const t2 = await money!.transfer(actor, { fromId: trading.id, toId: wallet.id, amount: '1', idempotencyKey: key() });
  assert.equal(t2.ok ? 'ok' : t2.code, 'insufficient', 'no open trades any more: normal rules');
});

test('house limit: real orders that grow the net position past the cap are refused; ones that shrink it pass', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const net = async () => Number((await db!.raw(`SELECT coalesce(sum(CASE WHEN side = 'buy' THEN volume_centilots ELSE -volume_centilots END), 0) AS v FROM positions WHERE symbol = 'EURUSD' AND account_kind = 'real' AND status = 'open'`, []))[0]!.v);
  const start = await net();
  const capped = new TradingService({ repo: repo!, prices, ledger, realAllowed: async () => 'ok', houseLimitCentilots: () => Math.abs(start) + 100 });
  const { user, a, actor } = await account('real', { leverage: 500 });
  await fundReal(actor, a.id, '5000');
  const side = start >= 0 ? 'buy' : 'sell';
  const other = side === 'buy' ? 'sell' : 'buy';
  const first = await capped.open(user.id, a, { symbol: 'EURUSD', side, volume: '1', idempotencyKey: key() });
  assert.ok(first.ok, show(first));
  const tooMuch = await capped.open(user.id, a, { symbol: 'EURUSD', side, volume: '0.01', idempotencyKey: key() });
  assert.equal(tooMuch.ok ? 'ok' : tooMuch.code, 'exposure');
  const shrink = await capped.open(user.id, a, { symbol: 'EURUSD', side: other, volume: '0.50', idempotencyKey: key() });
  assert.ok(shrink.ok, 'an order against the house position is fine');
  const { user: du, a: da } = await account('demo');
  assert.ok((await capped.open(du.id, da, { symbol: 'EURUSD', side, volume: '5', idempotencyKey: key() })).ok, 'demo accounts are not capped');
  for (const p of [first, shrink]) if (p.ok) assert.ok((await capped.close(user.id, a, { positionId: p.position.id, idempotencyKey: key() })).ok);
});

test('margin preview: right numbers, read only, owner only, hostile input and stale prices refused', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo', { demoUnits: 5_500 });
  const pv = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1' });
  assert.ok(pv.ok, show(pv));
  if (pv.ok) { assert.equal(pv.marginMinor, '108502'); assert.equal(pv.freeAfterMinor, String(550_000 - 108_502)); assert.equal(pv.enough, true); }
  const big = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '10' });
  assert.ok(big.ok && !big.enough, 'too big is shown as not enough');
  assert.equal((await repo!.openPositions(user.id, a.id)).length, 0, 'a preview never opens a trade');
  const other = await account('demo');
  const foreign = await svc!.preview(other.user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1' });
  assert.equal(foreign.ok ? 'ok' : foreign.code, 'account');
  for (const volume of ['0', '-1', '1e3', '101', 'x', null]) {
    const r = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume });
    assert.equal(r.ok ? 'ok' : r.code, 'volume', String(volume));
  }
  const bad = await svc!.preview(user.id, a, { symbol: "EURUSD' OR 1=1", side: 'buy', volume: '1' });
  assert.equal(bad.ok ? 'ok' : bad.code, 'symbol');
  setQ('EURUSD', 108_500, 108_502, true);
  const stale = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1' });
  assert.equal(stale.ok ? 'ok' : stale.code, 'noPrice');
  setQ('EURUSD', 108_500, 108_502);
  // What the stop loss / take profit would make or lose (risk calculator): 10 pips on 1 lot EURUSD = 100.00 USD.
  const lv = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', stopLoss: '1.08402', takeProfit: '1.08602' });
  assert.ok(lv.ok, show(lv));
  if (lv.ok) { assert.equal(lv.slMinor, '-10000'); assert.equal(lv.tpMinor, '10000'); }
  const sv = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '0.5', stopLoss: '1.08600' });
  if (sv.ok) { assert.equal(sv.slMinor, '-5000'); assert.equal(sv.tpMinor, undefined); } else assert.fail(show(sv));
  for (const level of ['x', '1.0850001', '-1', '1e9', "1' OR 1=1"]) {
    const r = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', stopLoss: level });
    assert.equal(r.ok ? 'ok' : r.code, 'sl', level);
  }
  // Pending order price (risk calculator for pending orders): the stop loss is counted from that price, not the market.
  const pp = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', stopLoss: '1.08000', price: '1.08100' });
  if (pp.ok) assert.equal(pp.slMinor, '-10000'); else assert.fail(show(pp));
  for (const price of ['x', '-1', '1e9', '1.0850001', "1' OR 1=1", {}]) {
    const r = await svc!.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', stopLoss: '1.08000', price });
    assert.equal(r.ok ? 'ok' : r.code, 'price', String(price));
  }
  assert.equal((await repo!.openPositions(user.id, a.id)).length, 0, 'a level preview never opens a trade');
});

test('pending orders: kind from the market, fill once at the server price, cancel, fail, owner only, hostile input', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo', { demoUnits: 5_000 });
  const byId = async (id: string) => (id === a.id ? a : null);
  // Kind comes from the market: buy below the ask = limit; sell below the bid = stop.
  const lim = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.10', price: '1.08400', stopLoss: '1.08200', takeProfit: '1.08600', idempotencyKey: key() });
  assert.ok(lim.ok, show(lim));
  if (!lim.ok) return;
  assert.equal(lim.order.kind, 'limit');
  const stop = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '0.10', price: '1.08300', idempotencyKey: key() });
  assert.ok(stop.ok && stop.order.kind === 'stop');
  // Same key twice: one order.
  const k = key();
  const one = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', price: '1.09000', idempotencyKey: k });
  const two = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', price: '1.09000', idempotencyKey: k });
  assert.ok(one.ok && two.ok && one.order.id === two.order.id && !two.created);
  // Refusals.
  const code = (r: { ok: boolean; code?: string }) => (r.ok ? 'ok' : r.code);
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '1.08502', idempotencyKey: key() })), 'pendingPrice');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '1.084001', idempotencyKey: key() })), 'price');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '-1', idempotencyKey: key() })), 'price');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: { $gt: 0 }, idempotencyKey: key() })), 'price');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '1.08400', stopLoss: '1.08500', idempotencyKey: key() })), 'sl');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'hold', volume: '0.1', price: '1.08400', idempotencyKey: key() })), 'side');
  assert.equal(code(await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '1.08400', idempotencyKey: 'x' })), 'busy');
  const other = await account('demo');
  assert.equal(code(await svc!.placePending(other.user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', price: '1.08400', idempotencyKey: key() })), 'account');
  assert.equal(code(await svc!.cancelPending(other.user.id, other.a, { orderId: lim.order.id })), 'notPending');
  assert.equal(code(await svc!.modifyPending(other.user.id, other.a, { orderId: lim.order.id, stopLoss: '' })), 'notPending');
  // Price not there yet: nothing fills.
  assert.deepEqual(await svc!.fillPending(byId, { tradingAccountId: a.id, userId: user.id }), { filled: 0, failed: 0 });
  // Cancel the far buy order; it can never fill afterwards.
  assert.ok((await svc!.cancelPending(user.id, a, { orderId: one.order.id })).ok);
  assert.equal(code(await svc!.cancelPending(user.id, a, { orderId: one.order.id })), 'notPending');
  // Price falls through both levels: 5 sweeps at once fill it exactly once, at the market price, with its SL/TP.
  setQ('EURUSD', 108_290, 108_292);
  const fills = await pool(Array.from({ length: 5 }, () => () => svc!.fillPending(byId)), 5);
  assert.equal(fills.reduce((n, f) => n + f.filled, 0), 2, 'the buy limit and the sell stop each fill once');
  const open = await repo!.openPositions(user.id, a.id);
  assert.equal(open.length, 2);
  const buy = open.find((p) => p.side === 'buy')!;
  assert.equal(buy.openPricePoints, 108_292);
  assert.equal(buy.stopLossPoints, 108_200);
  const done = await svc!.orders(user.id, a);
  assert.ok(done.ok && done.pending.length === 0 && done.done.filter((o) => o.status === 'filled').length === 2);
  // Not enough margin when it triggers: the order fails instead of waiting forever.
  const huge = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '50', price: '1.08500', idempotencyKey: key() });
  assert.ok(huge.ok && huge.order.kind === 'limit');
  setQ('EURUSD', 108_510, 108_512);
  const f2 = await svc!.fillPending(byId);
  assert.ok(f2.failed >= 1);
  const after2 = await repo!.getPending(user.id, huge.ok ? huge.order.id : '');
  assert.equal(after2?.status, 'failed');
  assert.equal(after2?.failureReason, 'margin');
  // The database refuses a second life, changed terms and deletes.
  await assert.rejects(db!.raw(`UPDATE pending_orders SET status = 'pending', done_at = NULL, failure_reason = NULL WHERE id = $1`, [after2!.id]));
  const waiting = await svc!.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.01', price: '1.08000', idempotencyKey: key() });
  assert.ok(waiting.ok);
  if (waiting.ok) {
    await assert.rejects(db!.raw(`UPDATE pending_orders SET price_points = 1 WHERE id = $1`, [waiting.order.id]));
    await assert.rejects(db!.raw(`UPDATE pending_orders SET status = 'filled', done_at = now() WHERE id = $1`, [waiting.order.id]), 'filled needs a position');
    await assert.rejects(db!.raw(`DELETE FROM pending_orders WHERE id = $1`, [waiting.order.id]));
    await assert.rejects(db!.raw(`UPDATE trading_accounts SET status = 'archived' WHERE id = $1`, [a.id]), 'no archive while an order waits');
    assert.ok((await svc!.cancelPending(user.id, a, { orderId: waiting.order.id })).ok);
  }
  for (const p of open) assert.ok((await svc!.close(user.id, a, { positionId: p.id, idempotencyKey: key() })).ok);
});

test('races: 20 orders at once never use more margin than the money; 10 closes at once pay once', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo', { demoUnits: 5_500 }); // 1 lot needs 1,085.02: room for 5
  const results = await pool(Array.from({ length: 20 }, () => () => svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() })), 20);
  const ok = results.filter((r) => r.ok).length;
  assert.equal(ok, 5, `exactly 5 fit (${ok}): ${results.filter((r) => !r.ok).map((r) => (r.ok ? '' : r.code)).join(',')}`);
  const open = await repo!.openPositions(user.id, a.id);
  assert.equal(open.length, 5);
  const target = open[0]!;
  setQ('EURUSD', 108_602, 108_604);
  const closes = await pool(Array.from({ length: 10 }, () => () => svc!.close(user.id, a, { positionId: target.id, idempotencyKey: key() })), 10);
  assert.equal(closes.filter((r) => r.ok).length, 1, 'closed exactly once');
  assert.equal(await demoBalance(a.id), 550_000n + 10_000n, 'paid exactly once');
});

test('the database refuses edits to agreed terms, re-opening, deleting, and foreign accounts', { skip: skip() }, async () => {
  setQ('EURUSD', 108_500, 108_502);
  const { user, a } = await account('demo');
  const other = await account('demo');
  const r = await svc!.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.1', idempotencyKey: key() });
  assert.ok(r.ok);
  if (!r.ok) return;
  const id = r.position.id;
  await assert.rejects(db!.raw(`UPDATE positions SET open_price_points = 1 WHERE id = $1 RETURNING id`, [id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE positions SET volume_centilots = 10000 WHERE id = $1 RETURNING id`, [id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE positions SET user_id = $2 WHERE id = $1 RETURNING id`, [id, other.user.id]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE positions SET status = 'closed' WHERE id = $1 RETURNING id`, [id]), /check/i, 'closing needs all close fields');
  await assert.rejects(db!.raw(`DELETE FROM positions WHERE id = $1 RETURNING id`, [id]), /never deleted/);
  await assert.rejects(db!.raw(
    `INSERT INTO positions (user_id, trading_account_id, account_kind, currency, symbol, side, volume_centilots, digits, contract_size,
       open_price_points, open_quote_ts, margin_minor, open_rate, open_key) VALUES ($1, $2, 'demo', 'USD', 'EURUSD', 'buy', 1, 5, 100000, 1, 1, 0, '1', $3) RETURNING id`,
    [user.id, other.a.id, `evil-${key()}`]), /active account of its owner/);
  await svc!.close(user.id, a, { positionId: id, idempotencyKey: key() });
  await assert.rejects(db!.raw(`UPDATE positions SET stop_loss_points = 5 WHERE id = $1 RETURNING id`, [id]), /closed position/);
  await assert.rejects(db!.raw(`UPDATE trade_deals SET profit_minor = 999 WHERE trading_account_id = $1 RETURNING id`, [a.id]), /append-only/);
});

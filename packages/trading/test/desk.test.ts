/**
 * Dealing desk (platform brief Step 8): exposure per symbol, the page filter, the house limit setting, every open trade
 * valued as the customer sees it, and desk closes: only with an executed two-person request naming this trade (the
 * database refuses anything else), at the market price, through the ledger, once.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor } from '@helogen/money';
import { exposure, houseMaxCentilots, deskFilter } from '../src/desk.ts';
import { TradingRepo, type Position } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck, type DeskRow } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const pos = (o: Partial<Position>): Position => ({
  id: key(), ticket: '1', userId: 'u', tradingAccountId: 'a', accountKind: 'real', currency: 'USD', symbol: 'EURUSD', side: 'buy', volume: 100, digits: 5,
  contractSize: 100_000, openPricePoints: 108_500, openQuoteTs: 0, marginMinor: 0n, openRate: '1', stopLossPoints: null, takeProfitPoints: null, status: 'open',
  openedAt: new Date(), closePricePoints: null, closeRate: null, closeReason: null, profitMinor: null, closedAt: null, commissionMinor: null, swapMinor: 0n,
  spreadOpenMinor: null, spreadCloseMinor: null, closedBy: null, book: 'b', ...o,
});
const row = (o: Partial<Position>, pnl: bigint | null): DeskRow => ({ position: pos(o), accountNumber: '1', nowPoints: 1, pnlMinor: pnl });

test('exposure: net per symbol, share of the limit, customer result per currency; demo and closed trades left out', () => {
  const rows = [
    row({ side: 'buy', volume: 300 }, 1_000n), row({ side: 'sell', volume: 100 }, -400n), row({ side: 'buy', volume: 50, currency: 'EUR' }, 70n),
    row({ symbol: 'XAUUSD', side: 'sell', volume: 4_500 }, null), row({ symbol: 'BTCUSD', accountKind: 'demo', volume: 9_999 }, 5n),
    row({ symbol: 'BTCUSD', status: 'closed', volume: 9_999 }, 5n),
  ];
  const e = exposure(rows, 5_000);
  assert.deepEqual(e.map((l) => [l.symbol, l.trades, l.buyCentilots, l.sellCentilots, l.netCentilots, l.limitUsedBp, l.unpriced]), [
    ['XAUUSD', 1, 0, 4_500, -4_500, 9_000, 1],
    ['EURUSD', 3, 350, 100, 250, 500, 0],
  ], 'largest net first; demo and closed trades are not the house risk');
  assert.deepEqual(e[1]!.customerPnl, [{ currency: 'EUR', minor: 70n }, { currency: 'USD', minor: 600n }]);
  assert.deepEqual(e[0]!.customerPnl, [], 'no fresh price: no result counted');
  assert.equal(exposure(rows, 5_000, 'demo')[0]!.symbol, 'BTCUSD');
  assert.equal(exposure(rows, 0)[0]!.limitUsedBp, 0, 'a zero limit never divides by zero');
  assert.deepEqual(exposure([], 5_000), []);
  const withA = exposure([...rows, row({ symbol: 'EURUSD', side: 'buy', volume: 1_000, book: 'a' }, 9_999n)], 5_000);
  const eur = withA.find((l) => l.symbol === 'EURUSD')!;
  assert.deepEqual([eur.trades, eur.netCentilots, eur.limitUsedBp, eur.aBookCentilots], [4, 250, 500, 1_000], 'A-book trades are covered at the LP: shown apart, not house risk');
  assert.deepEqual(eur.customerPnl, [{ currency: 'EUR', minor: 70n }, { currency: 'USD', minor: 600n }], 'A-book results are not the house result');
});

test('house limit setting and page filter: bad input falls back safely', () => {
  assert.equal(houseMaxCentilots(undefined), 5_000);
  assert.equal(houseMaxCentilots('12.5'), 1_250);
  for (const bad of ['', '0', '-3', 'abc', '1e9', 'Infinity', '10001']) assert.equal(houseMaxCentilots(bad), 5_000, bad);
  assert.deepEqual(deskFilter({}), { kind: 'real', symbol: null, account: null });
  assert.deepEqual(deskFilter({ kind: 'all', symbol: ' eurusd ', account: '20123456' }), { kind: 'all', symbol: 'EURUSD', account: '20123456' });
  assert.deepEqual(deskFilter({ kind: ['demo'], symbol: "EURUSD'; DROP TABLE positions;--", account: '12ab' }), { kind: 'real', symbol: null, account: null });
});

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const setQ = (bid: number, ask: number, stale = false) => quotes.set('EURUSD', { bidPoints: bid, askPoints: ask, stale, ts: Date.now() });
let open = true;
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return q.stale ? { ok: false, reason: 'stale', message: 'old' } : { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

test('desk close: valued like the customer sees it; only an approved request for this trade; ledger; once', { skip: skip() }, async () => {
  const ledger = new LedgerRepo(db!.query);
  const repo = new TradingRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const money = new MoneyService({ repo: ledger, providers: [psp], controls: { paused: async () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'raw', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test') RETURNING id`, [user.id, String(20_000_000 + Math.floor(Math.random() * 70_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '7', kind: 'real', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false, commissionPerLotMinor: 350 };
  const actor = { user, reauthOk: true, withdrawalLockedUntil: null } as MoneyActor;
  const accs = await money.accounts(actor, [{ id, number: '7', currency: 'USD', status: 'active', nickname: '', typeName: 'Raw' }]);
  const dep = await money.startDeposit(actor, { accountId: accs.find((x) => x.tradingAccountId === id)!.id, amount: '5000', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(dep.ok); if (!dep.ok) return;
  const hook = psp.finishPayment(dep.deposit.providerRef!, true)!;
  assert.equal(await money.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature']!, timestamp: hook.headers['x-demo-timestamp']! }), 'ok');

  const svc = new TradingService({ repo, prices, ledger, realAllowed: async () => 'ok', sessions: { isOpen: async () => open } });
  const accountFor = async (x: string) => (x === id ? a : null);
  setQ(108_500, 108_510);
  const o = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  setQ(108_600, 108_620);
  const book = await svc.deskBook(accountFor);
  const mine = book.rows.find((r) => r.position.id === o.position.id)!;
  assert.equal(mine.nowPoints, 108_600, 'a buy closes at the bid');
  assert.equal(mine.pnlMinor, 9_000n - 700n, '90 points less the round-turn commission, as the customer sees it');
  assert.equal(mine.accountNumber, '7');

  // Staff and a request that is not (yet) executed.
  const staff = async (roles: string) => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Dealer', $2::text[], 'active') RETURNING id`, [`d.${key()}@helogen.local`, `{${roles}}`]))[0]!.id);
  const asker = await staff('finance'), approver = await staff('admin');
  const ask = async (positionId: string, by = asker) => String((await db!.raw(`INSERT INTO approval_requests (kind, payload, reason, requested_by) VALUES ('position_close', $1::jsonb, 'Risk limit hit', $2) RETURNING id`, [JSON.stringify({ positionId }), by]))[0]!.id);
  const approve = async (rid: string) => { await db!.raw(`INSERT INTO approval_votes (request_id, staff_id, vote) VALUES ($1, $2, 'approve')`, [rid, approver]); await db!.raw(`UPDATE approval_requests SET status = 'executed', decided_at = now() WHERE id = $1`, [rid]); };
  const rid = await ask(o.position.id);
  await assert.rejects(svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: rid }), /approved request/, 'pending: the database refuses');
  const otherTrade = await ask(randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'));
  await approve(otherTrade);
  await assert.rejects(svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: otherTrade }), /approved request/, 'a request for another trade');
  await approve(rid);
  await assert.rejects(svc.adminClose(accountFor, o.position.id, { closedBy: approver, closeRequestId: rid }), /approved request/, 'must name the staff member who asked');
  await assert.rejects(db!.raw(`UPDATE positions SET close_reason = 'admin' WHERE id = $1`, [o.position.id]), /check|approved/, 'no desk close by hand');
  assert.deepEqual(await svc.adminClose(accountFor, '00000000-0000-4000-8000-000000000000', { closedBy: asker, closeRequestId: rid }), { ok: false, code: 'notOpen' });
  assert.deepEqual(await svc.adminClose(async () => null, o.position.id, { closedBy: asker, closeRequestId: rid }), { ok: false, code: 'account' });

  open = false;
  assert.deepEqual(await svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: rid }), { ok: false, code: 'market' }, 'closed market');
  open = true; setQ(108_600, 108_620, true);
  assert.deepEqual(await svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: rid }), { ok: false, code: 'market' }, 'stale price');
  setQ(108_600, 108_620);
  const before = await ledger.reconcile();
  const c = await svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: rid });
  assert.ok(c.ok && !c.already, show(c)); if (!c.ok) return;
  assert.equal(c.position.closeReason, 'admin');
  assert.equal(c.position.closedBy, asker);
  assert.equal(c.position.profitMinor, 9_000n - 700n);
  const again = await svc.adminClose(accountFor, o.position.id, { closedBy: asker, closeRequestId: rid });
  assert.ok(again.ok && again.already, 'running the request again changes nothing');
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM journal_entries WHERE idempotency_key = $1`, [`trade:${o.position.id}`]))[0]!.n, 1, 'money moved once');
  assert.deepEqual((await db!.raw(`SELECT kind FROM broker_income WHERE position_id = $1 ORDER BY kind`, [o.position.id])).map((r) => r.kind), ['commission', 'spread']);
  assert.deepEqual((await ledger.reconcile()).problems, before.problems);
  const hist = await svc.closedTrades(user.id, a);
  assert.ok(hist.ok && hist.trades.some((x) => x.id === o.position.id && x.reason === 'admin'), 'the customer sees why it closed');

  // A trade the customer closed first: the request finds nothing to close.
  const o2 = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'sell', volume: '0.5', idempotencyKey: key() });
  assert.ok(o2.ok); if (!o2.ok) return;
  const r2 = await ask(o2.position.id); await approve(r2);
  assert.ok((await svc.close(user.id, a, { positionId: o2.position.id, idempotencyKey: key() })).ok);
  assert.deepEqual(await svc.adminClose(accountFor, o2.position.id, { closedBy: asker, closeRequestId: r2 }), { ok: false, code: 'notOpen' });
});

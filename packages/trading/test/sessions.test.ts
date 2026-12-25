/**
 * Trading sessions and market holidays (platform brief Step 4): staff input is cleaned, the open/closed check follows
 * the weekly windows (symbol over category) and holidays, and while a market is closed no trade opens or closes,
 * pending orders keep waiting and stop loss does not fire.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { parseWindows, windowsText, cleanSession, cleanHoliday, minuteOfWeek, inWindows, SessionBook, sessionSections, WEEK_MINUTES } from '../src/sessions.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');
const at = (iso: string) => new Date(iso);

test('windows: parse, print back, and refuse broken or hostile input', () => {
  assert.deepEqual(parseWindows('24/7'), [[0, WEEK_MINUTES]]);
  assert.deepEqual(parseWindows('Sun 22:00 - Fri 22:00'), [[1320, 8520]]);
  assert.deepEqual(parseWindows('mon 14:30 - mon 21:00\nTue 14:30 - Tue 21:00'), [[2310, 2700], [3750, 4140]]);
  assert.deepEqual(parseWindows('Sat 22:00 - Sun 00:00'), [[9960, WEEK_MINUTES]], 'ends at the end of the week');
  assert.equal(windowsText([[1320, 8520]]), 'Sun 22:00 - Fri 22:00');
  assert.equal(windowsText([[0, WEEK_MINUTES]]), '24/7');
  assert.deepEqual(parseWindows(windowsText([[2310, 2700], [3750, 4140]])), [[2310, 2700], [3750, 4140]], 'round trip');
  const bad = ['', 'always', 'Fri 22:00 - Sun 22:00', 'Mon 25:00 - Tue 01:00', 'Mon 08:00 - Mon 08:00', 'Funday 08:00 - Mon 09:00',
    'Mon 08:00 - Mon 12:00\nMon 11:00 - Mon 13:00', 'Mon 8:00 - Mon 9:00', "Mon 08:00 - Mon 09:00'; DROP TABLE market_sessions;--",
    Array.from({ length: 51 }, (_, i) => `Mon ${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')} - Mon ${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15 + 10).padStart(2, '0')}`).join('\n')];
  for (const b of bad) assert.equal(typeof parseWindows(b), 'string', JSON.stringify(b).slice(0, 60));
});

test('sessions and holidays: staff input is cleaned', () => {
  const known = new Set(['EURUSD', 'BTCUSD']);
  assert.deepEqual(cleanSession({ scope: 'forex', windows: '24/7' }, known), { scope: 'forex', windows: [[0, WEEK_MINUTES]] });
  assert.deepEqual(cleanSession({ scope: 'eurusd', windows: 'Mon 00:00 - Fri 22:00' }, known), { scope: 'EURUSD', windows: [[1440, 8520]] });
  for (const scope of ['GBPUSD', 'all', 'FOREX', '', 'crypto; DROP']) assert.equal(typeof cleanSession({ scope, windows: '24/7' }, known), 'string', scope);
  const today = '2026-12-08';
  assert.deepEqual(cleanHoliday({ day: '2026-12-25', scope: 'forex', name: 'Christmas Day' }, known, today), { key: '2026-12-25:forex', day: '2026-12-25', scope: 'forex', name: 'Christmas Day', active: true });
  assert.equal((cleanHoliday({ day: '2026-12-08', scope: 'all', name: 'Today' }, known, today) as { key: string }).key, '2026-12-08:all');
  const bad: Record<string, unknown>[] = [
    { day: '2026-12-07' }, { day: '2026-02-30' }, { day: '25/12/2026' }, { day: '2101-01-01' }, { scope: 'GBPUSD' }, { scope: 'everything' },
    { name: 'X' }, { name: 'x'.repeat(81) }, { name: '' },
  ];
  for (const b of bad) assert.equal(typeof cleanHoliday({ day: '2026-12-25', scope: 'forex', name: 'Christmas Day', ...b }, known, today), 'string', JSON.stringify(b));
  // Removing a past holiday is allowed (active false); adding one is not.
  assert.equal(typeof cleanHoliday({ day: '2026-12-01', scope: 'forex', name: 'Old', active: 'false' }, known, today), 'object');
});

test('minute of the week and windows (UTC)', () => {
  assert.equal(minuteOfWeek(at('2026-12-06T00:00:00Z')), 0, 'Sunday 00:00');
  assert.equal(minuteOfWeek(at('2026-12-06T22:00:00Z')), 1320);
  assert.equal(minuteOfWeek(at('2026-12-12T23:59:00Z')), WEEK_MINUTES - 1, 'Saturday 23:59');
  assert.equal(inWindows([[1320, 8520]], 1319), false);
  assert.equal(inWindows([[1320, 8520]], 1320), true, 'start is open');
  assert.equal(inWindows([[1320, 8520]], 8520), false, 'end is closed');
});

test('the seed hours, symbol over category, holidays, and edits only with an approved request', { skip: skip() }, async () => {
  const now = Date.parse('2026-12-08T12:00:00Z'); // Tuesday noon UTC
  const book = new SessionBook(db!.query, 0, () => now);
  const open = (s: string, iso: string) => book.isOpen(s, at(iso));
  assert.equal(await open('EURUSD', '2026-12-08T12:00:00Z'), true, 'forex on Tuesday');
  assert.equal(await open('EURUSD', '2026-12-12T12:00:00Z'), false, 'forex on Saturday');
  assert.equal(await open('EURUSD', '2026-12-06T21:59:00Z'), false, 'Sunday before 22:00');
  assert.equal(await open('EURUSD', '2026-12-06T22:00:00Z'), true, 'Sunday 22:00');
  assert.equal(await open('EURUSD', '2026-12-11T22:00:00Z'), false, 'Friday 22:00');
  assert.equal(await open('BTCUSD', '2026-12-12T12:00:00Z'), true, 'crypto on Saturday');
  const metal = String((await db!.raw(`SELECT symbol FROM market_symbols WHERE category = 'metals' LIMIT 1`, []))[0]?.symbol ?? '');
  if (metal) {
    assert.equal(await open(metal, '2026-12-08T22:30:00Z'), false, 'metals daily break');
    assert.equal(await open(metal, '2026-12-08T23:00:00Z'), true);
  }
  assert.equal(await open('NOSUCH', '2026-12-12T12:00:00Z'), true, 'unknown symbol with no category: no hours set');
  assert.equal(await new SessionBook().isOpen('EURUSD', at('2026-12-12T12:00:00Z')), true, 'no database = always open');

  await assert.rejects(db!.raw(`UPDATE market_sessions SET windows = '[[0,10080]]' WHERE scope = 'forex'`, []), /two-person/);
  await assert.rejects(db!.raw(`INSERT INTO market_holidays (key, day, scope, name) VALUES ('2026-12-25:all', '2026-12-25', 'all', 'Sneaky')`, []), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM market_sessions WHERE scope = 'forex'`, []), /append-only/);
  const section = sessionSections(book, async () => ['EURUSD', 'BTCUSD'], () => '2026-12-08');
  assert.equal(await section.market_sessions.clean({ scope: 'forex', windows: 'Sun 22:00 - Fri 22:00' }), 'Nothing changed.');
  assert.equal(await section.market_holidays.clean({ day: '2026-12-25', scope: 'forex', name: 'Christmas Day', active: 'false' }), 'This holiday does not exist.');
  const c = await section.market_holidays.clean({ day: '2026-12-25', scope: 'forex', name: 'Christmas Day' });
  assert.equal(typeof c, 'object');
  if (typeof c === 'object') assert.match(c.summary, /Holiday 2026-12-25 \(forex\): Christmas Day/);
});

const quotes = new Map<string, LiveQuote>();
const prices = {
  async tradeCheck(symbol: string): Promise<PriceCheck> { const q = quotes.get(symbol)!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols(): Promise<SymbolInfo[]> { return [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }]; },
  async quotes() { return new Map(quotes); },
};

test('closed market: no open, no close, pending orders wait, stop loss waits for the open', { skip: skip() }, async () => {
  let marketOpen = true;
  const svc = new TradingService({ repo: new TradingRepo(db!.query), prices, ledger: null, realAllowed: async () => 'off', sessions: { isOpen: async () => marketOpen } });
  quotes.set('EURUSD', { bidPoints: 100_000, askPoints: 100_000, stale: false, ts: Date.now() });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, 'demo', 'standard', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', 10000000) RETURNING id`, [user.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind: 'demo', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false };
  const o = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.10', stopLoss: '0.99000', idempotencyKey: key() });
  assert.ok(o.ok); if (!o.ok) return;

  marketOpen = false;
  const blocked = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '0.10', idempotencyKey: key() });
  assert.equal(blocked.ok ? 'ok' : blocked.code, 'closed');
  const placed = await svc.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', price: '0.98000', volume: '0.10', idempotencyKey: key() });
  assert.equal(placed.ok ? 'ok' : placed.code, 'closed', 'no new pending orders while closed');
  const shut = await svc.close(user.id, a, { positionId: o.position.id, idempotencyKey: key() });
  assert.equal(shut.ok ? 'ok' : shut.code, 'closed');
  // The price falls through the stop loss while the market is closed: nothing happens until it opens.
  quotes.set('EURUSD', { bidPoints: 98_500, askPoints: 98_500, stale: false, ts: Date.now() });
  const acct = async () => a;
  const only = { tradingAccountId: id, userId: user.id };
  await svc.sweep(acct, only);
  assert.equal(String((await db!.raw(`SELECT status FROM positions WHERE id = $1`, [o.position.id]))[0]!.status), 'open');

  marketOpen = true;
  await svc.sweep(acct, only);
  assert.equal(String((await db!.raw(`SELECT status FROM positions WHERE id = $1`, [o.position.id]))[0]!.status), 'closed', 'stop loss fires at the open');
});

test('a pending order that triggers while the market is closed keeps waiting', { skip: skip() }, async () => {
  let marketOpen = true;
  const svc = new TradingService({ repo: new TradingRepo(db!.query), prices, ledger: null, realAllowed: async () => 'off', sessions: { isOpen: async () => marketOpen } });
  quotes.set('EURUSD', { bidPoints: 100_000, askPoints: 100_000, stale: false, ts: Date.now() });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, 'demo', 'standard', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', 10000000) RETURNING id`, [user.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind: 'demo', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false };
  const placed = await svc.placePending(user.id, a, { symbol: 'EURUSD', side: 'buy', price: '0.99000', volume: '0.10', idempotencyKey: key() });
  assert.ok(placed.ok); if (!placed.ok) return;
  marketOpen = false;
  quotes.set('EURUSD', { bidPoints: 98_900, askPoints: 98_900, stale: false, ts: Date.now() });
  const only = { tradingAccountId: id, userId: user.id };
  await svc.sweep(async () => a, only);
  const count = async (table: string, status: string) => Number((await db!.raw(`SELECT count(*)::int AS n FROM ${table} WHERE trading_account_id = $1 AND status = $2`, [id, status]))[0]!.n);
  assert.equal(await count('positions', 'open'), 0, 'not filled while closed');
  assert.equal(await count('pending_orders', 'pending'), 1, 'still waiting');
  marketOpen = true;
  await svc.sweep(async () => a, only);
  assert.equal(await count('positions', 'open'), 1, 'filled at the open');
  assert.equal(await count('pending_orders', 'filled'), 1);
});

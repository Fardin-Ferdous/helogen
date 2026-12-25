/**
 * Market settings on a real PostgreSQL database: shipped symbols, add / edit / switches, history (append-only, real
 * staff only), live within the refresh time, the database refusing bad rows, racing editors, and the feed following.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { testDb, pool, type TestDb } from '../../money/test/db.ts';
import { MarketConfigService, MARKET_MESSAGES, DEFAULT_SYMBOLS } from '../src/config.ts';
import { MarketFeed } from '../src/feed.ts';
import type { PriceProvider, ProviderQuote } from '../src/providers.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
let clock = Date.now();
const svc = () => new MarketConfigService({ query: db!.query, providers: ['binance', 'binance_futures', 'hyperliquid', 'tradermade'], now: () => clock });
const staff = async () => String((await db!.raw(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Dealer', ARRAY['admin'], 'active') RETURNING id`, [`m.${randomBytes(5).toString('hex')}@helogen.local`]))[0]!.id);
const form = { symbol: 'AVAXUSD', name: 'Avalanche / US Dollar', category: 'crypto', provider: 'binance', sourceSymbol: 'AVAXUSDT', digits: '3', markupPoints: '20', minSpreadPoints: '0', tradeMode: 'open', sortOrder: '90', enabled: 'on' };

test('shipped: every default symbol (0012, 0046, 0055, 0056, 0059), all on live keyless sources and switched on, Binance first', { skip: skip() }, async () => {
  const st = await svc().state();
  assert.equal(st.ok, true);
  assert.equal(st.symbols.length, DEFAULT_SYMBOLS.length);
  assert.deepEqual(st.symbols.map((s) => [s.symbol, s.provider, s.sourceSymbol, s.tradeMode]).sort(),
    DEFAULT_SYMBOLS.map((s) => [s.symbol, s.provider, s.sourceSymbol, s.tradeMode]).sort(), 'the database matches the shipped list');
  assert.deepEqual(st.symbols.slice(0, 2).map((s) => [s.symbol, s.provider, s.sourceSymbol]), [['BTCUSD', 'binance', 'BTCUSDT'], ['BTCUSDT', 'binance', 'BTCUSDT']]);
  assert.deepEqual(st.symbols.filter((s) => s.provider === 'hyperliquid').map((s) => [s.symbol, s.sourceSymbol]), [['GBPUSD', 'GBP'], ['USDJPY', 'JPY']]);
  // 0059: the crypto crosses are chart only (USD accounts cannot settle BTC- or USDT-quoted trades); the rest trade.
  assert.deepEqual(st.symbols.filter((s) => s.tradeMode !== 'open').map((s) => s.symbol).sort(), ['BTCUSDT', 'ETHBTC']);
  assert.equal(st.symbols.filter((s) => !s.enabled).length, 0, 'every shipped symbol is on');
  assert.equal(st.symbols.filter((s) => s.provider === 'tradermade').length, 0, 'nothing waits for a paid key');
  assert.equal(st.symbols.filter((s) => s.provider === 'demo').length, 0, 'no practice prices left');
  assert.deepEqual(st.settings, { tradingPaused: false, pauseReason: null, staleAfterMs: 5000, maxJumpBp: 1000 });
});

test('add, edit, quick switches, history with who and why; same values write nothing', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  const add = await s.save(who, 'add', form, 'new coin');
  assert.ok(add.ok && add.changed);
  assert.deepEqual(await s.save(who, 'add', form), { ok: false, message: MARKET_MESSAGES.exists });
  assert.deepEqual(await s.save(who, 'edit', { ...form, symbol: 'NOPEUSD' }), { ok: false, message: MARKET_MESSAGES.missing });
  const edit = await s.save(who, 'edit', { ...form, markupPoints: '50' }, 'wider');
  assert.ok(edit.ok && edit.changed);
  const same = await s.save(who, 'edit', { ...form, markupPoints: '50' });
  assert.ok(same.ok && !same.changed, 'nothing written');
  assert.ok((await s.quick(who, 'AVAXUSD', { tradeMode: 'close_only' }, 'risk')).ok);
  assert.ok((await s.quick(who, 'AVAXUSD', { enabled: false })).ok);
  const cur = (await s.get('AVAXUSD'))!;
  assert.deepEqual([cur.markupPoints, cur.tradeMode, cur.enabled], [50, 'close_only', false]);
  const h = await s.history('AVAXUSD');
  assert.equal(h.length, 4);
  assert.equal(h[3]!.oldRow, null, 'first entry: added');
  assert.deepEqual([h[2]!.oldRow?.markup_points, h[2]!.newRow.markup_points, h[2]!.reason], [20, 50, 'wider']);
  assert.ok(h.every((x) => x.staffId === who));
});

test('whole-market pause needs a reason; settings history; limits refused', { skip: skip() }, async () => {
  const s = svc(); const who = await staff();
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: true, reason: '' }), { ok: false, message: MARKET_MESSAGES.reason });
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: true, reason: '<script>' }), { ok: false, message: MARKET_MESSAGES.reason });
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: false, staleAfterMs: '500' }), { ok: false, message: MARKET_MESSAGES.stale });
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: false, maxJumpBp: '99999' }), { ok: false, message: MARKET_MESSAGES.jump });
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: true, reason: 'Big news at 18:30' }), { ok: true, changed: true });
  assert.deepEqual((await s.state()).settings, { tradingPaused: true, pauseReason: 'Big news at 18:30', staleAfterMs: 5000, maxJumpBp: 1000 });
  assert.deepEqual(await s.saveSettings(who, { tradingPaused: false, reason: 'news over' }), { ok: true, changed: true });
  assert.deepEqual((await s.state()).settings.pauseReason, null, 'reason cleared when open');
  const h = await s.history('settings');
  assert.deepEqual(h.map((x) => x.newRow.trading_paused), [false, true]);
});

test('the database refuses bad rows, deleting symbols, editing history, unknown staff', { skip: skip() }, async () => {
  const q = db!.raw;
  await assert.rejects(q(`UPDATE market_symbols SET markup_points = -1 WHERE symbol = 'BTCUSD' RETURNING symbol`, []));
  await assert.rejects(q(`UPDATE market_symbols SET trade_mode = 'yolo' WHERE symbol = 'BTCUSD' RETURNING symbol`, []));
  await assert.rejects(q(`UPDATE market_symbols SET name = '<b>x' WHERE symbol = 'BTCUSD' RETURNING symbol`, []));
  await assert.rejects(q(`UPDATE market_settings SET trading_paused = true, pause_reason = NULL RETURNING id`, []), /market_pause_needs_reason|check/);
  await assert.rejects(q(`INSERT INTO market_settings (id) VALUES (false) RETURNING id`, []), /check|violates/, 'one settings row only');
  await assert.rejects(q(`DELETE FROM market_symbols WHERE symbol = 'BTCUSD' RETURNING symbol`, []), /cannot be deleted/);
  await assert.rejects(q(`UPDATE market_history SET reason = 'x' RETURNING id`, []), /append-only/);
  await assert.rejects(q(`DELETE FROM market_history RETURNING id`, []), /append-only/);
  await assert.rejects(q(`SELECT market_settings_save(true, 'x y z', 5000, 1000, gen_random_uuid()) AS ok`, []), /foreign key|violates/, 'only real staff');
});

class Fixed implements PriceProvider {
  readonly id = 'binance'; readonly label = 'Binance'; readonly live = true;
  async fetch(sources: readonly string[]): Promise<ProviderQuote[]> { return sources.map((s) => ({ source: s, bid: '10.000', ask: '10.001', ts: clock })); }
}

test('live: the feed follows the Admin CMS within the refresh time; 10 editors at once stay consistent', { skip: skip() }, async () => {
  const site = svc(); const cms = svc(); const who = await staff();
  const feed = new MarketFeed({ config: site, providers: [new Fixed()], production: true, minIntervalMs: 0, now: () => clock });
  await cms.save(who, 'add', { ...form, symbol: 'LIVEUSD', sourceSymbol: 'LIVEUSDT', markupPoints: '0' });
  clock += 3_100;
  assert.equal((await feed.snapshot()).quotes.find((x) => x.symbol === 'LIVEUSD')?.spread, '1');
  await cms.quick(who, 'LIVEUSD', { tradeMode: 'paused' });
  assert.equal((await feed.tradeCheck('LIVEUSD', 'open')).ok, true, 'cached up to 3 seconds');
  clock += 3_100;
  const c = await feed.tradeCheck('LIVEUSD', 'open');
  assert.ok(!c.ok && c.reason === 'symbol_paused', 'then live');
  const writers = await Promise.all(Array.from({ length: 4 }, () => staff()));
  const rs = await pool(Array.from({ length: 10 }, (_, i) => () => cms.save(writers[i % 4]!, 'edit', { ...form, symbol: 'LIVEUSD', sourceSymbol: 'LIVEUSDT', markupPoints: String(100 + i) })), 10);
  assert.ok(rs.every((r) => r.ok), JSON.stringify(rs));
  const final = (await cms.get('LIVEUSD'))!.markupPoints;
  const h = await cms.history('LIVEUSD', 50);
  assert.equal(h[0]!.newRow.markup_points, final, 'the newest history entry is the live setting');
  assert.equal(h.filter((x) => Number(x.newRow.markup_points) >= 100).length, 10, 'every change kept');
});

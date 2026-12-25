/**
 * Contract specs per symbol (platform brief Step 3): the seed equals the old code values, staff input is cleaned,
 * trades follow the symbol's lot limits and leverage cap, and an open trade keeps the contract size it opened with.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cleanSpec, defaultSpec, volumeFits, SpecBook, specsSection, type SymbolSpec } from '../src/specs.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import type { Category } from '../src/contract.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');

test('volume limits: min, max and step', () => {
  const s: SymbolSpec = { contractSize: 100_000, minVolume: 10, maxVolume: 1000, volumeStep: 5, maxLeverage: 500 };
  assert.equal(volumeFits(10, s), true);
  assert.equal(volumeFits(15, s), true);
  assert.equal(volumeFits(12, s), false, 'off step');
  assert.equal(volumeFits(5, s), false, 'below min');
  assert.equal(volumeFits(1005, s), false, 'above max');
  assert.equal(volumeFits(1, undefined), true, 'no spec = the general 0.01-100 rule only');
});

test('staff input: hostile or broken specs are refused', () => {
  const known = new Set(['EURUSD']);
  const good = { symbol: 'eurusd', contractSize: '100000', minVolume: '0.01', maxVolume: '50', volumeStep: '0.01', maxLeverage: '500' };
  assert.deepEqual(cleanSpec(good, known), { symbol: 'EURUSD', contract_size: 100000, min_volume: 1, max_volume: 5000, volume_step: 1, max_leverage: 500 });
  const bad: Record<string, unknown>[] = [
    { symbol: 'GBPUSD' }, { contractSize: '0' }, { contractSize: '1e5' }, { contractSize: '2000000' }, { contractSize: '-5' },
    { minVolume: '0' }, { minVolume: '0.001' }, { maxVolume: '101' }, { minVolume: '2', maxVolume: '1' },
    { minVolume: '0.10', maxVolume: '1.00', volumeStep: '0.20' }, { maxLeverage: '0' }, { maxLeverage: '3001' }, { maxLeverage: '1.5' },
    { symbol: "EURUSD'; DROP TABLE symbol_specs;--" },
  ];
  for (const b of bad) assert.equal(typeof cleanSpec({ ...good, ...b }, known), 'string', JSON.stringify(b));
});

test('the seed equals the code defaults for every market symbol; edits need an approved request', { skip: skip() }, async () => {
  const book = new SpecBook(db!.query, 0);
  const syms = await db!.raw(`SELECT symbol, category FROM market_symbols`, []);
  const specs = await book.all(true);
  // Symbols added after the 0027 seed (0055 metals, 0056 energy) have no row: they use the code default until staff
  // approve a change. Every saved row must equal the default, and every symbol must end up with its default.
  assert.ok(specs.size <= syms.length);
  for (const [sym] of specs) assert.ok(syms.some((r) => String(r.symbol) === sym), `row for an unknown symbol ${sym}`);
  for (const r of syms) assert.deepEqual(specs.get(String(r.symbol)) ?? defaultSpec(String(r.symbol), r.category as Category), defaultSpec(String(r.symbol), r.category as Category), String(r.symbol));
  const effective = await book.attach(syms.map((r) => ({ symbol: String(r.symbol), category: r.category as Category })));
  for (const e of effective) assert.deepEqual(e.spec, defaultSpec(e.symbol, e.category), `${e.symbol} trades on its default`);
  await assert.rejects(db!.raw(`UPDATE symbol_specs SET max_leverage = 3000 WHERE symbol = 'EURUSD'`, []), /two-person/);
  await assert.rejects(db!.raw(`DELETE FROM symbol_specs WHERE symbol = 'EURUSD'`, []), /append-only/);
  const section = specsSection(book, async () => syms.map((r) => ({ symbol: String(r.symbol), category: r.category as Category })));
  assert.equal(await section.clean({ symbol: 'EURUSD', contractSize: '100000', minVolume: '0.01', maxVolume: '100', volumeStep: '0.01', maxLeverage: '1000' }), 'Nothing changed.');
});

const quotes = new Map<string, LiveQuote>();
let spec: SymbolSpec = defaultSpec('EURUSD', 'forex');
const prices = {
  async tradeCheck(symbol: string): Promise<PriceCheck> { const q = quotes.get(symbol)!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols(): Promise<SymbolInfo[]> { return [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open', spec }]; },
  async quotes() { return new Map(quotes); },
};

test('trades follow the symbol spec; an open trade keeps its contract size', { skip: skip() }, async () => {
  const svc = new TradingService({ repo: new TradingRepo(db!.query), prices, ledger: null, realAllowed: async () => 'off' });
  quotes.set('EURUSD', { bidPoints: 100_000, askPoints: 100_000, stale: false, ts: Date.now() });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, 'demo', 'standard', 'mt5', 'USD', 2000, 'scrypt$x', 'Helogen-Test', 10000000) RETURNING id`, [user.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000))]))[0]!.id);
  const a: TradeAccount = { id, userId: user.id, number: '1', kind: 'demo', currency: 'USD', leverage: 2000, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false };
  spec = { contractSize: 100_000, minVolume: 10, maxVolume: 200, volumeStep: 10, maxLeverage: 100 };
  const open = (volume: string) => svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume, idempotencyKey: key() });
  for (const v of ['0.01', '0.15', '3.00']) { const r = await open(v); assert.equal(r.ok ? 'ok' : r.code, 'volumeSymbol', v); }
  // Margin uses the symbol's cap (1:100), not the account's 1:2000: 1 lot × 100,000 × 1.00000 / 100 = 1,000.00.
  const p = await svc.preview(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1.00' });
  assert.ok(p.ok);
  if (p.ok) assert.equal(p.marginMinor, '100000');
  const o = await open('0.20');
  assert.ok(o.ok);
  if (!o.ok) return;
  assert.equal(o.position.contractSize, 100_000);
  // Staff change the contract size later: the open trade is still valued and closed on 100,000.
  spec = { ...spec, contractSize: 1 };
  quotes.set('EURUSD', { bidPoints: 100_100, askPoints: 100_100, stale: false, ts: Date.now() });
  const c = await svc.close(user.id, a, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok);
  if (c.ok) assert.equal(c.position.profitMinor, 2000n, '0.20 lot × 100,000 × 0.00100 = 20.00');
});

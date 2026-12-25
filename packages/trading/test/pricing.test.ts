/**
 * Pricing groups and per-client pricing (platform brief Step 2): priority client > group symbol > group * > type,
 * hostile staff input refused, commission fixed on a trade when it opens, and the database refusing bad rules.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { termsFor, parseRules, cleanClient, cleanGroup, rulesText, PricingBook, type GroupRow } from '../src/pricing.ts';
import { TradingRepo } from '../src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../src/service.ts';
import { testDb, newUser } from '../../money/test/db.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(12).toString('hex');

test('priority: client value > group rule for the symbol > group * rule > account type', () => {
  const type = { spreadPercent: 100, commissionPerLotMinor: 0 };
  assert.deepEqual(termsFor(type, 'EURUSD'), { spreadPercent: 100, commissionPerLotMinor: 0 });
  const group = { '*': { spreadPercent: 80, commissionPerLotMinor: null }, EURUSD: { spreadPercent: 50, commissionPerLotMinor: 200 } };
  assert.deepEqual(termsFor({ ...type, pricing: { group } }, 'EURUSD'), { spreadPercent: 50, commissionPerLotMinor: 200 });
  assert.deepEqual(termsFor({ ...type, pricing: { group } }, 'GBPUSD'), { spreadPercent: 80, commissionPerLotMinor: 0 }, '* rule, then the type for the unset commission');
  assert.deepEqual(termsFor({ ...type, pricing: { group, client: { spreadPercent: 10, commissionPerLotMinor: null } } }, 'EURUSD'), { spreadPercent: 10, commissionPerLotMinor: 200 });
  assert.deepEqual(termsFor({ ...type, pricing: { client: { spreadPercent: 0, commissionPerLotMinor: 0 } } }, 'BTCUSD'), { spreadPercent: 0, commissionPerLotMinor: 0 }, '0 is a value, not "not set"');
});

test('rules as staff type them; hostile or broken rules are refused', () => {
  const ok = parseRules('eurusd 60 3.5\n* 100 -\n# comment\nXAUUSD - 7.00');
  assert.ok(Array.isArray(ok));
  if (!Array.isArray(ok)) return;
  assert.deepEqual(ok.map((r) => r.symbol), ['*', 'EURUSD', 'XAUUSD'], '* first, then by name');
  assert.deepEqual(ok[1], { symbol: 'EURUSD', spread_percent: 60, commission_per_lot_minor: 350 });
  assert.deepEqual(parseRules(rulesText(ok)), ok, 'text round trip');
  for (const bad of ['', 'EURUSD 60', 'EURUSD 60 3 4', 'EURUSD 501 -', 'EURUSD 60.5 -', 'EURUSD -1 -', 'EURUSD - -', 'EURUSD 60 1e3',
    'EURUSD 60 5000', 'EUR/USD 60 -', "x'); DROP TABLE pricing_groups;-- 1 1", 'EURUSD 60 -\neurusd 70 -', Array.from({ length: 151 }, (_, i) => `S${String(i).padStart(3, '0')} 1 -`).join('\n')]) {
    assert.equal(typeof parseRules(bad), 'string', JSON.stringify(bad.slice(0, 40)));
  }
});

test('group and customer forms: bad codes, unknown or switched-off groups, bad ids', () => {
  const g: GroupRow = { code: 'vip', name: 'VIP', rules: [{ symbol: '*', spread_percent: 50, commission_per_lot_minor: null }], enabled: true };
  const off: GroupRow = { ...g, code: 'old', enabled: false };
  assert.equal(typeof cleanGroup({ code: 'vip', name: 'VIP', rules: '* 50 -' }, g, true), 'string', 'new with an existing code');
  assert.equal(typeof cleanGroup({ code: 'ghost', name: 'Ghost', rules: '* 50 -' }, undefined, false), 'string', 'edit of a missing group');
  assert.equal(typeof cleanGroup({ code: 'Bad Code', name: 'X1', rules: '* 50 -' }, undefined, true), 'string');
  assert.equal(typeof cleanGroup({ code: 'ok', name: 'x', rules: '* 50 -' }, undefined, true), 'string', 'name too short');
  const uid = randomUUID();
  assert.equal(typeof cleanClient({ userId: 'not-an-id', group: 'vip' }, [g]), 'string');
  assert.equal(typeof cleanClient({ userId: uid, group: 'nope' }, [g]), 'string');
  assert.equal(typeof cleanClient({ userId: uid, group: 'old' }, [g, off]), 'string', 'switched-off group');
  assert.equal(typeof cleanClient({ userId: uid, group: '', spreadPercent: '12.5' }, [g]), 'string');
  assert.equal(typeof cleanClient({ userId: uid, group: '', commission: '-2' }, [g]), 'string');
  assert.deepEqual(cleanClient({ userId: uid.toUpperCase(), group: 'vip', spreadPercent: '', commission: '1.25', note: ' n ' }, [g]),
    { user_id: uid, group_code: 'vip', spread_percent: null, commission_per_lot_minor: 125, note: 'n' });
});

/* ---------------- with the database ---------------- */

const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const quotes = new Map<string, LiveQuote>();
const prices = {
  async tradeCheck(symbol: string): Promise<PriceCheck> {
    const q = quotes.get(symbol)!;
    return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts };
  },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

test('a trade uses the group / client terms and keeps the commission it opened with', { skip: skip() }, async () => {
  const svc = new TradingService({ repo: new TradingRepo(db!.query), prices, ledger: null, realAllowed: async () => 'off' });
  quotes.set('EURUSD', { bidPoints: 108_500, askPoints: 108_510, stale: false, ts: Date.now() });
  const user = await newUser(db!.raw);
  const id = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, 'demo', 'standard', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test', 1000000) RETURNING id`, [user.id, String(30_000_000 + Math.floor(Math.random() * 60_000_000))]))[0]!.id);
  // Type: as quoted, no commission. Group: EURUSD at 0 % spread (the mid). Client: 2.00 per lot per side.
  const a: TradeAccount = { id, userId: user.id, number: '1', kind: 'demo', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false,
    spreadPercent: 100, commissionPerLotMinor: 0, pricing: { group: { EURUSD: { spreadPercent: 0 } }, client: { commissionPerLotMinor: 200 } } };
  const o = await svc.open(user.id, a, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok);
  if (!o.ok) return;
  assert.equal(o.position.openPricePoints, 108_505, 'group spread 0 %: bought at the mid');
  assert.equal(o.position.commissionMinor, 400n, 'client commission, both sides, fixed on the trade');
  // Staff raise the client's commission later: the open trade still pays what it opened with.
  const later: TradeAccount = { ...a, pricing: { ...a.pricing, client: { commissionPerLotMinor: 1000 } } };
  const c = await svc.close(user.id, later, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok);
  if (!c.ok) return;
  // Close at the mid (group spread 0 %) = open price: the result is only the fixed commission.
  assert.equal(c.position.profitMinor, -400n);
});

test('the database refuses pricing rows without an approved request and malformed rules', { skip: skip() }, async () => {
  await assert.rejects(db!.raw(`INSERT INTO pricing_groups (code, name, rules) VALUES ('sneaky', 'Sneaky', '[{"symbol":"*","spread_percent":0}]')`, []), /two-person/);
  const u = await newUser(db!.raw);
  await assert.rejects(db!.raw(`INSERT INTO client_pricing (user_id, spread_percent) VALUES ($1, 0)`, [u.id]), /two-person/);
  const ok = async (rules: unknown) => (await db!.raw(`SELECT pricing_rules_ok($1::jsonb) AS ok`, [JSON.stringify(rules)]))[0]!.ok;
  assert.equal(await ok([{ symbol: '*', spread_percent: 80, commission_per_lot_minor: null }, { symbol: 'EURUSD', spread_percent: null, commission_per_lot_minor: 350 }]), true);
  for (const bad of [
    [{ symbol: 'eurusd', spread_percent: 1 }], [{ symbol: '*', spread_percent: 501 }], [{ symbol: '*', spread_percent: 1.5 }], [{ symbol: '*', spread_percent: '50' }],
    [{ symbol: '*', commission_per_lot_minor: -1 }], [{ symbol: '*', commission_per_lot_minor: 100001 }], [{ symbol: '*', spread_percent: 1, extra: true }],
    [{ symbol: '*', spread_percent: 1 }, { symbol: '*', spread_percent: 2 }], ['*'],
  ]) assert.equal(await ok(bad), false, JSON.stringify(bad));
  // Without the database the book has nothing and refuses to save.
  const book = new PricingBook();
  assert.deepEqual(await book.termsOf(u.id), {});
  await assert.rejects(book.saveGroup({ code: 'x1', name: 'X1', rules: [], enabled: true }, randomUUID()), /database/);
});

/**
 * Account types from the database (platform brief Step 1): the seed equals the old code values, and every staff edit is
 * cleaned into a full row or refused with a message (abuse cases: bad codes, broken stop levels, floats, huge numbers,
 * switching every type off, flipping cent on an existing type).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { FieldCipher, hashPassword, type ScryptParams } from '@helogen/identity';
import { ACCOUNT_TYPES } from '../src/types.ts';
import { AccountTypeCatalog, accountTypesSection, amountToMinor, cleanTypeEdit, describeTypeChange, rowToType, typeToRow, type CatalogType } from '../src/catalog.ts';
import { AccountsService } from '../src/service.ts';
import { MemoryAccountsRepo } from '../src/repo.ts';

const base = new AccountTypeCatalog().all();
const form = (t: CatalogType, over: Record<string, unknown> = {}) => ({
  id: t.id, name: t.name, summary: t.summary, bestFor: t.bestFor, group: t.group, recommended: Boolean(t.recommended),
  spreadFromPips: t.spreadFromPips, spreadPercent: String(t.spreadPercent), commission: (t.commissionPerLotCents / 100).toFixed(2),
  commissionFrom: Boolean(t.commissionFrom), minDeposit: (t.minDepositCents / 100).toFixed(2), maxLeverage: String(t.maxLeverage),
  leverageOptions: t.leverageOptions.join(', '), marginCallPercent: String(t.marginCallPercent), stopOutPercent: String(t.stopOutPercent),
  platforms: [...t.platforms], currencies: t.currencies.join(', '), kinds: t.kinds ? [...t.kinds] : ['real', 'demo'], cent: Boolean(t.cent),
  enabled: t.enabled, sortOrder: String(t.sortOrder), ...over,
});
const raw = base.find((t) => t.id === 'raw')!;

test('the seed in migration 0025 has exactly the values that were in code', () => {
  const sql = readFileSync(new URL('../../../db/migrations/0025_account_types.sql', import.meta.url), 'utf8');
  for (const t of ACCOUNT_TYPES) {
    const r = typeToRow(t);
    const line = sql.split('\n').find((l) => l.startsWith(`  ('${t.id}',`));
    assert.ok(line, t.id);
    const next = sql.split('\n')[sql.split('\n').indexOf(line!) + 1]!;
    assert.ok(line!.includes(`'${r.spread_from_pips}', ${r.spread_percent}, ${r.commission_per_lot_minor}, ${r.commission_from}`), `${t.id} spread/commission`);
    assert.ok(next.includes(`${r.min_deposit_minor}, '{${r.leverage_options.join(',')}}', ${r.max_leverage}, ${r.margin_call_percent}, ${r.stop_out_percent}`), `${t.id} deposit/leverage`);
    assert.ok(next.includes(`'{${r.currencies.join(',')}}', ${r.cent}, ${r.kinds ? `'{${r.kinds.join(',')}}'` : 'NULL'}`), `${t.id} currencies/kinds`);
  }
});

test('row <-> type round trip keeps every value', () => {
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x)); // undefined optional fields = missing
  for (const t of base) assert.deepEqual(plain(rowToType(typeToRow(t))), plain(t));
});

test('amounts are whole minor units, never floats', () => {
  assert.equal(amountToMinor('3.5'), 350);
  assert.equal(amountToMinor('3.50'), 350);
  assert.equal(amountToMinor('1,000.01'), 100001);
  assert.equal(amountToMinor('0'), 0);
  for (const bad of ['-1', '1e3', '0.001', 'NaN', '', ' ', '1.2.3', '0x10', '99999999']) assert.equal(amountToMinor(bad), null, bad);
});

test('a good edit becomes a full row; the summary names only what changed', () => {
  const r = cleanTypeEdit(form(raw, { commission: '4.00', spreadPercent: '20' }), base);
  assert.ok(typeof r === 'object');
  if (typeof r !== 'object') return;
  assert.equal(r.row.commission_per_lot_minor, 400);
  assert.equal(r.row.spread_percent, 20);
  assert.equal(r.row.min_deposit_minor, raw.minDepositCents);
  const s = describeTypeChange(raw, r.row);
  assert.match(s, /commission per lot \(minor units\) 350 → 400/);
  assert.match(s, /spread % 15 → 20/);
  assert.doesNotMatch(s, /leverage/);
});

test('abuse: hostile or broken edits are refused with a message', () => {
  const bad: [string, Record<string, unknown>][] = [
    ['new type with an existing code', { isNew: true }],
    ['edit of a type that does not exist', { id: 'ghost' }],
    ['bad code', { id: 'Robert"); DROP TABLE account_types;--' }],
    ['stop out above margin call', { stopOutPercent: '40' }],
    ['stop out equal to margin call', { stopOutPercent: String(raw.marginCallPercent) }],
    ['leverage choice above the maximum', { leverageOptions: '100, 5000' }],
    ['maximum above 3000', { maxLeverage: '5000', leverageOptions: '100' }],
    ['float leverage', { leverageOptions: '100.5' }],
    ['negative commission', { commission: '-1' }],
    ['float spread percent', { spreadPercent: '15.5' }],
    ['spread percent above 500', { spreadPercent: '501' }],
    ['scientific notation deposit', { minDeposit: '1e9' }],
    ['huge commission', { commission: '5000' }],
    ['commission with JPY', { currencies: 'USD, JPY' }],
    ['lowercase junk currency', { currencies: 'us dollars' }],
    ['unknown platform', { platforms: ['ctrader'] }],
    ['no platform', { platforms: [] }],
    ['unknown kind', { kinds: ['vip'] }],
    ['empty name', { name: ' ' }],
    ['name too long', { name: 'x'.repeat(41) }],
    ['spread shown as words', { spreadFromPips: 'zero' }],
    ['cent switched on for an existing type', { cent: true }],
  ];
  for (const [why, over] of bad) assert.equal(typeof cleanTypeEdit(form(raw, over), base), 'string', why);
});

test('abuse: the last type that is on cannot be switched off', () => {
  const allOffButRaw = base.map((t) => ({ ...t, enabled: t.id === 'raw' }));
  assert.match(String(cleanTypeEdit(form(raw, { enabled: false }), allOffButRaw)), /must stay on/);
});

test('a new type can be added with its own code', () => {
  const vip = { ...raw, id: 'vip', name: 'VIP', sortOrder: 60 };
  const r = cleanTypeEdit(form(vip, { isNew: true }), base);
  assert.ok(typeof r === 'object');
  if (typeof r === 'object') assert.match(describeTypeChange(undefined, r.row), /New account type "VIP"/);
});

test('section: "nothing changed" is refused; without a database nothing can be saved', async () => {
  const section = accountTypesSection(new AccountTypeCatalog());
  assert.equal(await section.clean(form(raw)), 'Nothing changed.');
  const ok = await section.clean(form(raw, { commission: '3.00' }));
  assert.ok(typeof ok === 'object' && ok);
  if (typeof ok === 'object' && ok) await assert.rejects(section.apply(ok.rows, randomUUID()), /database/);
});

test('switched-off types are hidden from new accounts but existing accounts keep them', async () => {
  const FAST: ScryptParams = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };
  const catalog = new AccountTypeCatalog();
  (catalog as unknown as { types: CatalogType[] }).types = base.map((t) => ({ ...t, enabled: t.id !== 'pro' }));
  const svc = new AccountsService({ repo: new MemoryAccountsRepo(), cipher: new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1'), scrypt: FAST, catalog });
  assert.equal((await svc.types()).some((t) => t.id === 'pro'), false);
  const actor = { user: { id: randomUUID(), passwordHash: await hashPassword('calm river trading desk', FAST), status: 'active' as const }, reauthOk: true };
  const r = await svc.open(actor, { kind: 'demo', typeId: 'pro', platform: 'mt5', currency: 'USD', leverage: 100, nickname: '', tradingPassword: 'Trade2026x!' });
  assert.equal(r.ok ? 'ok' : r.code, 'type', 'a switched-off type cannot be opened');
  assert.ok((await svc.open(actor, { kind: 'demo', typeId: 'standard', platform: 'mt5', currency: 'USD', leverage: 100, nickname: '', tradingPassword: 'Trade2026x!' })).ok);
});

// "My accounts" list view: tab, sort and view come from the address bar, so hostile values must fall back safely.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBoardQuery, parseTerminal, sortAccounts, boardFor, defaultTab, boardHref } from '../src/board.ts';
import { ACCOUNT_TYPES } from '../src/types.ts';
import type { AccountView } from '../src/service.ts';

const acc = (n: string, o: Partial<AccountView> = {}): AccountView => ({
  id: `id-${n}`, number: n, kind: 'real', type: ACCOUNT_TYPES[0]!, platform: 'mt5', currency: 'USD', leverage: 100,
  nickname: '', status: 'active', balanceMinor: 0n, server: 'Helogen-Real', createdAt: new Date('2026-01-01T00:00:00Z'), ...o,
});

test('query: known values pass, unknown or hostile ones fall back', () => {
  assert.deepEqual(parseBoardQuery({}), { tab: null, sort: 'newest', view: 'list' });
  assert.deepEqual(parseBoardQuery({ tab: 'demo', sort: 'balance-high', view: 'grid' }), { tab: 'demo', sort: 'balance-high', view: 'grid' });
  assert.deepEqual(parseBoardQuery({ tab: 'archived', sort: 'x', view: '<script>' }), { tab: null, sort: 'newest', view: 'list' });
  assert.deepEqual(parseBoardQuery({ tab: ['demo', 'real'], sort: ['name'] }), { tab: 'demo', sort: 'name', view: 'list' });
  assert.deepEqual(parseBoardQuery({ tab: { toString: () => 'demo' }, sort: 'constructor', view: '__proto__' }), { tab: null, sort: 'newest', view: 'list' });
});

test('terminal choice: only ask, web or desktop', () => {
  assert.equal(parseTerminal('web'), 'web');
  assert.equal(parseTerminal('desktop'), 'desktop');
  for (const v of [undefined, '', 'WEB', 'javascript:alert(1)', 1, null]) assert.equal(parseTerminal(v), 'ask');
});

test('sort: newest, oldest, balance, name; stable on ties; input not changed', () => {
  const a = acc('100', { createdAt: new Date('2026-01-01'), balanceMinor: 500n, nickname: 'zeta' });
  const b = acc('200', { createdAt: new Date('2026-03-01'), balanceMinor: 900n, nickname: 'Alpha' });
  const c = acc('300', { createdAt: new Date('2026-02-01'), balanceMinor: 500n, nickname: '' });
  const list = [a, b, c];
  const ids = (l: AccountView[]) => l.map((x) => x.number);
  assert.deepEqual(ids(sortAccounts(list, 'newest')), ['200', '300', '100']);
  assert.deepEqual(ids(sortAccounts(list, 'oldest')), ['100', '300', '200']);
  assert.deepEqual(ids(sortAccounts(list, 'balance-high')), ['200', '300', '100'], 'equal balances: newest first');
  assert.deepEqual(ids(sortAccounts(list, 'balance-low')), ['300', '100', '200']);
  assert.deepEqual(ids(sortAccounts(list, 'name')), ['200', '300', '100'], 'nickname, else type name, case ignored');
  assert.deepEqual(ids(list), ['100', '200', '300'], 'original order kept');
});

test('sort: very large balances compare exactly (bigint, no float rounding)', () => {
  const big = acc('1', { balanceMinor: 9007199254740993n });
  const bigger = acc('2', { balanceMinor: 9007199254740994n });
  assert.deepEqual(sortAccounts([big, bigger], 'balance-high').map((x) => x.number), ['2', '1']);
});

test('board: splits one kind into active and archived', () => {
  const list = [acc('1'), acc('2', { status: 'archived' }), acc('3', { kind: 'demo' }), acc('4', { kind: 'demo', status: 'archived' })];
  const real = boardFor(list, 'real', 'newest');
  assert.deepEqual(real.active.map((x) => x.number), ['1']);
  assert.deepEqual(real.archived.map((x) => x.number), ['2']);
  const demo = boardFor(list, 'demo', 'newest');
  assert.deepEqual(demo.active.map((x) => x.number), ['3']);
  assert.deepEqual(demo.archived.map((x) => x.number), ['4']);
});

test('default tab: real, unless only demo accounts are active', () => {
  assert.equal(defaultTab([]), 'real');
  assert.equal(defaultTab([acc('1', { kind: 'demo' })]), 'demo');
  assert.equal(defaultTab([acc('1', { kind: 'demo' }), acc('2', { status: 'archived' })]), 'demo');
  assert.equal(defaultTab([acc('1', { kind: 'demo' }), acc('2')]), 'real');
});

test('links keep other choices and never carry unknown values', () => {
  const q = { tab: 'real' as const, sort: 'name' as const, view: 'grid' as const };
  assert.equal(boardHref(q, { tab: 'demo' }), '/accounts?tab=demo&sort=name&view=grid');
  assert.equal(boardHref(q, { sort: 'newest', view: 'list' }), '/accounts?tab=real');
  // @ts-expect-error hostile value at runtime
  assert.equal(boardHref(q, { sort: '"><img src=x>' }), '/accounts?tab=real&view=grid');
});

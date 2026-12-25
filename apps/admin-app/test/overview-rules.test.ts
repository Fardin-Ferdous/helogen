import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onPortal, type Staff } from '@helogen/staff';
import { visibleQueues, todoOf, overviewBlocks, QUEUES, type QueueCounts } from '../lib/overview-rules.ts';

const person = (roles: Staff['roles'], status: Staff['status'] = 'active'): Staff => ({ id: '00000000-0000-4000-8000-000000000001', email: 'x@helogen.local', name: 'X', roles, status, createdAt: new Date(0) });
const counts: QueueCounts = { approvals: 2, withdrawals: 3, deposits: 4, nid: 5, tickets: 6, aml: 7, referrals: 8, partners: 9, mine: 1, amlBlock: 2 };
const keys = (s: Staff) => visibleQueues(s, counts).queues.map((q) => q.key);

test('an admin sees every queue and no "mine" line (their requests apply at once)', () => {
  const v = visibleQueues(person(['admin']), counts);
  assert.deepEqual(v.queues.map((q) => q.key), QUEUES.map((q) => q.key));
  assert.equal(v.mine, 0);
  assert.equal(todoOf(v.queues), 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9);
});

test('support sees only tickets: never money, ID documents, AML or approvals', () => {
  assert.deepEqual(keys(person(['support'])), ['tickets']);
  assert.equal(visibleQueues(person(['support']), counts).mine, 1);
});

test('finance sees money queues only; compliance sees KYC, AML, tickets, rewards and partners', () => {
  assert.deepEqual(keys(person(['finance'])), ['withdrawals', 'deposits']);
  assert.deepEqual(keys(person(['compliance'])), ['nid', 'tickets', 'aml', 'referrals', 'partners']);
});

test('an admin acting on the finance portal works only the finance queues (no approvals)', () => {
  const onFinance = onPortal(person(['admin', 'finance']), 'finance')!;
  assert.deepEqual(keys(onFinance), ['withdrawals', 'deposits']);
});

test('a disabled account sees nothing, even with the admin role', () => {
  assert.deepEqual(keys(person(['admin'], 'disabled')), []);
  const b = overviewBlocks(person(['admin'], 'disabled'));
  assert.deepEqual(b, { money: false, trading: false, customers: false, audit: false, switches: false });
});

test('blocks follow the pages they link to', () => {
  assert.deepEqual(overviewBlocks(person(['support'])), { money: false, trading: false, customers: true, audit: false, switches: false });
  assert.deepEqual(overviewBlocks(person(['finance'])), { money: true, trading: true, customers: true, audit: false, switches: true });
  assert.deepEqual(overviewBlocks(person(['compliance'])), { money: false, trading: false, customers: true, audit: true, switches: true });
});

test('AML blocking cases are marked urgent; bad counts never go negative or fractional', () => {
  const aml = visibleQueues(person(['compliance']), counts).queues.find((q) => q.key === 'aml')!;
  assert.equal(aml.urgent, true);
  assert.match(aml.note!, /2 blocking money/);
  const odd = visibleQueues(person(['admin']), { ...counts, approvals: -5, tickets: 2.7, nid: Number.NaN, amlBlock: 0 });
  assert.equal(odd.queues.find((q) => q.key === 'approvals')!.count, 0);
  assert.equal(odd.queues.find((q) => q.key === 'tickets')!.count, 2);
  assert.equal(odd.queues.find((q) => q.key === 'nid')!.count, 0);
  assert.equal(odd.queues.find((q) => q.key === 'aml')!.urgent, undefined);
});

test('every queue links to a page inside the staff panel', () => {
  for (const q of QUEUES) assert.match(q.href, /^\/[a-z-]*(\?[a-z_=]+)?$/);
});

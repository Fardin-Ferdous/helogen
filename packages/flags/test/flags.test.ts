import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlagRegistry, evaluate, bucket, KillSwitches, REQUEST_TTL_MS, type AuditEvent } from '../src/index.ts';

test('unknown flags are off', () => {
  const r = new FlagRegistry();
  assert.equal(r.isOn('does.not.exist'), false);
});

test('deny beats allow, allow beats default', () => {
  const def = { key: 'new.deposit', description: 'x', defaultOn: false, allow: ['u1', 'u2'], deny: ['u2'] };
  assert.equal(evaluate(def, { subjectId: 'u1' }), true);
  assert.equal(evaluate(def, { subjectId: 'u2' }), false);
  assert.equal(evaluate(def, { subjectId: 'u3' }), false);
});

test('country gate', () => {
  const def = { key: 'p2p.transfer', description: 'x', defaultOn: true, countries: ['BD'] };
  assert.equal(evaluate(def, { country: 'bd' }), true);
  assert.equal(evaluate(def, { country: 'IN' }), false);
  assert.equal(evaluate(def, {}), false);
});

test('rollout is deterministic and roughly proportional', () => {
  const def = { key: 'social.v2', description: 'x', defaultOn: false, rolloutPercent: 25 };
  let on = 0;
  for (let i = 0; i < 10000; i++) if (evaluate(def, { subjectId: `user-${i}` })) on++;
  assert.ok(on > 2200 && on < 2800, `got ${on}`);
  assert.equal(evaluate(def, { subjectId: 'user-7' }), evaluate(def, { subjectId: 'user-7' }));
  assert.equal(evaluate(def, {}), false, 'anonymous never in partial rollout');
});

test('rollout bounds 0 and 100', () => {
  assert.equal(evaluate({ key: 'aaa', description: '', defaultOn: true, rolloutPercent: 0 }, { subjectId: 'x' }), false);
  assert.equal(evaluate({ key: 'aaa', description: '', defaultOn: false, rolloutPercent: 100 }, {}), true);
});

test('bucket range', () => {
  for (const s of ['', 'a', 'é', 'x'.repeat(1000)]) {
    const b = bucket(s);
    assert.ok(b >= 0 && b < 100);
  }
});

test('registry rejects bad and duplicate keys', () => {
  const r = new FlagRegistry();
  assert.throws(() => r.register({ key: 'Bad Key', description: '', defaultOn: false }));
  r.register({ key: 'ok.flag', description: '', defaultOn: false });
  assert.throws(() => r.register({ key: 'ok.flag', description: '', defaultOn: false }), /Duplicate/);
});

function clock(start = 1_700_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

test('kill switch needs two different approvers, not the requester', () => {
  const c = clock();
  const k = new KillSwitches(c.now);
  k.request({ key: 'pause_withdrawals', engage: true, requestedBy: 'alice', reason: 'Provider reports fraud spike' });
  assert.throws(() => k.approve('pause_withdrawals', 'alice'), /own request/);
  k.approve('pause_withdrawals', 'bob');
  assert.equal(k.isEngaged('pause_withdrawals'), false, 'one approval is not enough');
  assert.throws(() => k.approve('pause_withdrawals', 'bob'), /already approved/);
  k.approve('pause_withdrawals', 'carol');
  assert.equal(k.isEngaged('pause_withdrawals'), true);
});

test('kill switch auto-expires', () => {
  const c = clock();
  const k = new KillSwitches(c.now);
  k.request({ key: 'read_only_mode', engage: true, requestedBy: 'a', reason: 'Trading bridge outage' });
  k.approve('read_only_mode', 'b', 60_000);
  k.approve('read_only_mode', 'c', 60_000);
  assert.equal(k.isEngaged('read_only_mode'), true);
  c.advance(60_001);
  assert.equal(k.isEngaged('read_only_mode'), false);
  assert.ok(k.audit.some((e) => e.action === 'expired'));
});

test('stale requests cannot be approved', () => {
  const c = clock();
  const k = new KillSwitches(c.now);
  k.request({ key: 'pause_deposits', engage: true, requestedBy: 'a', reason: 'PSP webhook failures' });
  c.advance(REQUEST_TTL_MS + 1);
  assert.throws(() => k.approve('pause_deposits', 'b'), /expired/);
});

test('reason is required and audit log is immutable', () => {
  const k = new KillSwitches();
  assert.throws(() => k.request({ key: 'pause_transfers', engage: true, requestedBy: 'a', reason: 'x' }), /reason/);
  k.request({ key: 'pause_transfers', engage: true, requestedBy: 'a', reason: 'Reconciliation mismatch' });
  assert.throws(() => {
    'use strict';
    (k.audit[0] as { actor: string }).actor = 'mallory';
  }, TypeError);
  assert.throws(() => (k.audit as AuditEvent[]).push({ at: 0, key: 'pause_transfers', action: 'engaged', actor: 'x' }), TypeError);
  assert.equal(k.audit.length, 1);
  assert.equal(k.audit[0]!.actor, 'a');
});

test('releasing also needs two approvers', () => {
  const k = new KillSwitches();
  k.request({ key: 'pause_withdrawals', engage: true, requestedBy: 'a', reason: 'Incident 42 started' });
  k.approve('pause_withdrawals', 'b');
  k.approve('pause_withdrawals', 'c');
  k.request({ key: 'pause_withdrawals', engage: false, requestedBy: 'b', reason: 'Incident 42 resolved' });
  k.approve('pause_withdrawals', 'a');
  assert.equal(k.isEngaged('pause_withdrawals'), true);
  k.approve('pause_withdrawals', 'c');
  assert.equal(k.isEngaged('pause_withdrawals'), false);
});

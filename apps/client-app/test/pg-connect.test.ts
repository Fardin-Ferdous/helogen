import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isConnectFailure, withConnectRetry } from '../lib/pg-connect.ts';

const noWait = { wait: async () => {} };

test('connect failures are retried and then succeed', async () => {
  let n = 0;
  const q = withConnectRetry(async () => { n += 1; if (n < 3) throw new Error('Connection terminated due to connection timeout'); return [{ ok: 1 }]; }, noWait);
  assert.deepEqual(await q('SELECT 1', []), [{ ok: 1 }]);
  assert.equal(n, 3);
});

test('gives up after the last try with the original error', async () => {
  let n = 0;
  const q = withConnectRetry(async () => { n += 1; throw new Error('timeout exceeded when trying to connect'); }, { ...noWait, tries: 3 });
  await assert.rejects(q('SELECT 1', []), /timeout exceeded/);
  assert.equal(n, 3);
});

test('abuse: an error from a statement that ran is never retried (no double write)', async () => {
  for (const msg of ['duplicate key value violates unique constraint', 'Connection terminated unexpectedly', 'canceling statement due to statement timeout', 'x Connection terminated due to connection timeout']) {
    let n = 0;
    const q = withConnectRetry(async () => { n += 1; throw new Error(msg); }, noWait);
    await assert.rejects(q('INSERT', []));
    assert.equal(n, 1, msg);
    assert.equal(isConnectFailure(new Error(msg)), false, msg);
  }
  assert.equal(isConnectFailure(null), false);
  assert.equal(isConnectFailure('Connection terminated due to connection timeout'), false);
});

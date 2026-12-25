import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineTimer } from '../lib/engine-timer.ts';
import { DEMO_NOTICE, withDemoNotice } from '../lib/demo-notice.ts';
import { checkBanners } from '@helogen/content';
import { cronAllowed } from '../lib/cron-auth.ts';

test('engine timer: a job runs on its own schedule and never twice at once', async () => {
  let t = 0, runs = 0; let done: () => void = () => {};
  const e = new EngineTimer([{ name: 'a', everyMs: 100, run: () => { runs++; return new Promise<void>((r) => { done = r; }); } }], () => {}, () => t);
  e.tick(); e.tick(); t = 500; e.tick();
  assert.equal(runs, 1, 'still running: not started again');
  done(); await new Promise((r) => setImmediate(r));
  e.tick(); assert.equal(runs, 2);
  done(); await new Promise((r) => setImmediate(r));
  t = 550; e.tick(); assert.equal(runs, 2, 'not due yet');
});

test('engine timer: one failing engine is reported and does not stop the others', async () => {
  const bad: string[] = [];
  const e = new EngineTimer([{ name: 'x', everyMs: 1, run: async () => { throw new Error('no'); } }, { name: 'y', everyMs: 1, run: async () => {} }], (n) => bad.push(n));
  assert.deepEqual(await e.all(), { x: false, y: true });
  assert.deepEqual(bad, ['x']);
});

test('daily job: only the exact secret opens it, and no secret set means closed', () => {
  const s = 's'.repeat(40);
  assert.equal(cronAllowed(`Bearer ${s}`, s), true);
  for (const h of [null, '', s, `Bearer ${s}x`, 'Bearer ', 'Bearer undefined']) assert.equal(cronAllowed(h, s), false);
  assert.equal(cronAllowed('Bearer undefined', undefined), false);
  assert.equal(cronAllowed('Bearer ', ''), false);
});

test('demo notice: first on a demo site, absent everywhere else', () => {
  const other = { ...DEMO_NOTICE, id: 'other' };
  assert.deepEqual(withDemoNotice([other], true).map((b) => b.id), ['demosite', 'other']);
  assert.deepEqual(withDemoNotice([other], false), [other]);
  assert.equal(checkBanners({ items: [DEMO_NOTICE] }).ok, true, 'passes the same checks as a staff announcement');
});

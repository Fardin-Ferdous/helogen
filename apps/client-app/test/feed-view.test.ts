import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerHealth, nextHealth, bannerFor, GRACE, type Health } from '../lib/feed-view.ts';

const q = (...stale: boolean[]) => stale.map((s) => ({ stale: s }));

test('one old symbol is partial (no banner); all old is stale; none is down', () => {
  assert.equal(answerHealth({ status: 'live', quotes: q(false, false) }), 'live');
  assert.equal(answerHealth({ status: 'stale', quotes: q(false, true) }), 'partial');
  assert.equal(answerHealth({ status: 'stale', quotes: q(true, true) }), 'stale');
  assert.equal(answerHealth({ status: 'live', quotes: [] }), 'down');
  assert.equal(answerHealth({ status: 'down', quotes: q(false) }), 'down');
  assert.equal(answerHealth(null), 'offline');
  assert.equal(bannerFor('partial'), null);
  assert.equal(bannerFor('live'), null);
});

test('a short hiccup never shows a banner; a lasting one does after GRACE answers', () => {
  let s: { shown: Health; bad: number } = { shown: 'live', bad: 0 };
  for (let i = 0; i < GRACE - 1; i++) s = nextHealth(s, 'stale');
  assert.equal(bannerFor(s.shown), null);
  s = nextHealth(s, 'live');
  assert.deepEqual(s, { shown: 'live', bad: 0 });
  for (let i = 0; i < GRACE; i++) s = nextHealth(s, 'offline');
  assert.equal(s.shown, 'offline');
  assert.equal(bannerFor(s.shown), 'offline');
});

test('abuse: alternating good and bad answers never flash the banner', () => {
  let s: { shown: Health; bad: number } = { shown: 'live', bad: 0 };
  for (let i = 0; i < 100; i++) { s = nextHealth(s, i % 2 ? 'live' : 'down'); assert.equal(bannerFor(s.shown), null); }
});

test('first answer bad: the table shows (as partial) until the problem lasts', () => {
  let s: { shown: Health; bad: number } = { shown: 'loading', bad: 0 };
  s = nextHealth(s, 'stale');
  assert.equal(s.shown, 'partial');
  for (let i = 1; i < GRACE; i++) s = nextHealth(s, 'stale');
  assert.equal(s.shown, 'stale');
});

test('a symbol is shown as old only after GRACE old answers in a row; a fresh one resets it', async () => {
  const { steadyQuotes } = await import('../lib/feed-view.ts');
  const runs = new Map<string, number>();
  const ans = (stale: boolean) => steadyQuotes([{ symbol: 'USOIL', stale }, { symbol: 'EURUSD', stale: false }], runs);
  for (let i = 1; i < GRACE; i++) assert.equal(ans(true)[0]!.stale, false, `answer ${i}`);
  assert.equal(ans(true)[0]!.stale, true);
  assert.equal(ans(false)[0]!.stale, false);
  assert.equal(ans(true)[0]!.stale, false);
  steadyQuotes([{ symbol: 'EURUSD', stale: false }], runs);
  assert.equal(runs.has('USOIL'), false);
});

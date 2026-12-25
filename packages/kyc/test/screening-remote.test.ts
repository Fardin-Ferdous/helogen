// Real sanctions list (UN consolidated XML): parsing, hostile input, download failures, refresh and breaker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUnConsolidated, RemoteListScreener } from '../src/screening.ts';

const xml = (individuals: string) => `<?xml version="1.0"?><CONSOLIDATED_LIST dateGenerated="2026-12-08">
<INDIVIDUALS>${individuals}</INDIVIDUALS><ENTITIES><ENTITY><DATAID>9</DATAID><FIRST_NAME>SOME COMPANY LTD</FIRST_NAME></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
const person = (ref: string, first: string, second: string, extra = '') =>
  `<INDIVIDUAL><DATAID>1</DATAID><FIRST_NAME>${first}</FIRST_NAME><SECOND_NAME>${second}</SECOND_NAME><REFERENCE_NUMBER>${ref}</REFERENCE_NUMBER>${extra}</INDIVIDUAL>`;

const LIST = xml(
  person('QDi.001', 'ERIC', 'BADEGE', '<INDIVIDUAL_ALIAS><QUALITY>Good</QUALITY><ALIAS_NAME>ERIC B. BADEGE</ALIAS_NAME></INDIVIDUAL_ALIAS><INDIVIDUAL_ALIAS><QUALITY>Low</QUALITY><ALIAS_NAME>BIG ERIC</ALIAS_NAME></INDIVIDUAL_ALIAS><INDIVIDUAL_DATE_OF_BIRTH><YEAR>1971</YEAR></INDIVIDUAL_DATE_OF_BIRTH>')
  + person('KPi.002', 'JOHN &amp; JACK', 'O&apos;NEIL'),
);

test('UN list: individuals with good aliases and birth year; entities and low-quality aliases skipped', () => {
  const l = parseUnConsolidated(LIST)!;
  assert.equal(l.kind, 'sanctions');
  assert.equal(l.entries.length, 2);
  assert.deepEqual(l.entries[0], { id: 'UN-QDi.001', names: ['ERIC BADEGE', 'ERIC B. BADEGE'], born: 1971 });
  assert.deepEqual(l.entries[1]!.names, ["JOHN & JACK O'NEIL"]);
});

test('UN list: hostile or broken input is refused, never half-read', () => {
  assert.equal(parseUnConsolidated('<html>maintenance</html>'), null);
  assert.equal(parseUnConsolidated(xml('')), null); // empty list = not loaded, never "nobody is sanctioned"
  assert.equal(parseUnConsolidated('x'.repeat(21 * 1024 * 1024)), null);
  assert.equal(parseUnConsolidated(123 as unknown as string), null);
  // A bad reference number or a one-word name is skipped (one word would match far too many customers).
  assert.equal(parseUnConsolidated(xml(person('bad"ref', 'ALPHA', 'BETA') + person('X.1', 'ONLY', ''))), null);
});

const ok = (body: string) => async () => ({ ok: true, status: 200, text: async () => body });

test('remote screener: matches a listed person, birth year lowers the score', async () => {
  const s = new RemoteListScreener({ sources: [{ url: 'https://lists.example/un.xml', parse: parseUnConsolidated }], fetchImpl: ok(LIST) });
  assert.equal((await s.screen({ firstName: 'Eric', lastName: 'Badege', birthYear: 1971 }))[0]?.entryId, 'UN-QDi.001');
  assert.deepEqual(await s.screen({ firstName: 'Eric', lastName: 'Badege', birthYear: 1990 }), []);
  assert.deepEqual(await s.screen({ firstName: 'Rahim', lastName: 'Uddin' }), []);
  assert.equal(s.status().entries, 2);
});

test('remote screener: no list = error (the caller opens a review), retries with backoff, then a breaker', async () => {
  let calls = 0;
  let now = 0;
  const errors: string[] = [];
  const s = new RemoteListScreener({
    sources: [{ url: 'https://lists.example/un.xml', parse: parseUnConsolidated }], tries: 2, now: () => now, breakMs: 60_000,
    fetchImpl: async () => { calls++; return { ok: false, status: 503, text: async () => '' }; }, onError: (m) => errors.push(m),
  });
  await assert.rejects(s.screen({ firstName: 'Eric', lastName: 'Badege' }), /not available/);
  assert.equal(calls, 2);
  // Within the break: no new download, still an error.
  await assert.rejects(s.screen({ firstName: 'Eric', lastName: 'Badege' }), /not available/);
  assert.equal(calls, 2);
  assert.ok(errors[0]?.includes('503'));
  now += 61_000;
  await assert.rejects(s.screen({ firstName: 'Eric', lastName: 'Badege' }));
  assert.equal(calls, 4);
});

test('remote screener: a failed daily refresh keeps the last good list', async () => {
  let now = 0;
  let body: string | null = LIST;
  const s = new RemoteListScreener({
    sources: [{ url: 'https://lists.example/un.xml', parse: parseUnConsolidated }], tries: 1, now: () => now,
    fetchImpl: async () => (body ? { ok: true, status: 200, text: async () => body! } : { ok: false, status: 500, text: async () => '' }),
  });
  assert.equal((await s.screen({ firstName: 'Eric', lastName: 'Badege' })).length, 1);
  body = '<html>down</html>';
  now += 25 * 3_600_000;
  await s.screen({ firstName: 'Rahim', lastName: 'Uddin' }); // starts a refresh in the background
  await s.refresh();
  assert.equal((await s.screen({ firstName: 'Eric', lastName: 'Badege' })).length, 1);
});

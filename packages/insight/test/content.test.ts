/**
 * Analytics content: cleaning, hostile providers, outages, the HTTPS adapter, address-bar filters.
 * Tests named "GATE:" are counted by the Phase 7 gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, cleanUrl, cleanFigure, cleanLevel, cleanTime } from '../src/sanitize.ts';
import { parseCalendar, parseViews, parseNews, LIMITS } from '../src/content.ts';
import { DemoInsightProvider, HttpInsightProvider, hostilePayload, type InsightProvider, type Feed } from '../src/providers.ts';
import { InsightService, parseCalendarFilter, parseSymbol, periodRange } from '../src/service.ts';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const HOSTS = ['example.com'];
const ALL_TEXT = (o: unknown): string[] => (typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(ALL_TEXT) : o && typeof o === 'object' ? Object.values(o).flatMap(ALL_TEXT) : []);

test('text: tags, scripts, entities, hidden and right-to-left characters are removed; length capped', () => {
  assert.equal(cleanText('<script>alert(1)</script>Rates <b>unchanged</b>', 100), 'Rates unchanged');
  assert.equal(cleanText('&lt;script&gt;alert(1)&lt;/script&gt;Dollar', 100), 'Dollar');
  assert.equal(cleanText('<img src=x onerror=alert(1)>Jobs', 100), 'Jobs');
  assert.equal(cleanText('Gold \u202Eevil\u202C rally\u200B', 100), 'Gold evil rally');
  assert.equal(cleanText('a\u0000b\u0007c\nd\te', 100), 'a b c d e');
  assert.equal(cleanText('Fed &amp; ECB &#8212; &#x2014;', 100), 'Fed & ECB — —');
  assert.equal(cleanText('&#0;&#xD800;&#99999999;ok', 100), 'ok');
  assert.equal(cleanText('x'.repeat(200_000), 10), `${'x'.repeat(9)}…`);
  assert.equal(cleanText('EUR < USD and 5 > 3', 100), 'EUR < USD and 5 > 3'); // real comparisons stay (shown as text)
  for (const bad of [undefined, null, 5, {}, [], '   ', '<p></p>']) assert.equal(cleanText(bad, 10), null);
});

test('links: https on allowed hosts only', () => {
  assert.equal(cleanUrl('https://news.example.com/a?b=1', HOSTS), 'https://news.example.com/a?b=1');
  assert.equal(cleanUrl('https://example.com/', HOSTS), 'https://example.com/');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'http://example.com/', 'https://user:pass@example.com/', 'https://example.com:8443/',
    'https://evil.example/', 'https://example.com.evil.example/', 'https://evilexample.com/', '//example.com/x', 'https://exa mple.com/', `https://example.com/${'a'.repeat(3000)}`, ' https://example.com/\u0000', 'https://example.com\\@evil.example/']) {
    assert.equal(cleanUrl(bad, HOSTS), null, bad);
  }
  assert.equal(cleanUrl('https://example.com/', []), null); // no allow-list = no links
});

test('figures, levels and times: fixed patterns only', () => {
  for (const ok of ['3.2%', '-0.4%', '256K', '1,250', '52.1', '−0.3%', '+0.25%', '12.4B', 52]) assert.notEqual(cleanFigure(ok), null, String(ok));
  for (const bad of ['javascript:alert(1)', '<b>3%</b>', '1e309', 'NaN', Infinity, '3%; DROP', '', '1'.repeat(30)]) assert.equal(cleanFigure(bad), null, String(bad));
  assert.equal(cleanLevel('1.08450'), '1.08450');
  for (const bad of ['1.08;DROP', '-5', -5, '0', 'NaN', '1e5', '<1>']) assert.equal(cleanLevel(bad), null, String(bad));
  assert.equal(cleanTime('2026-12-07T08:30:00Z', NOW, 30), '2026-12-07T08:30:00.000Z');
  assert.equal(cleanTime('2026-12-07T08:30:00+06:00', NOW, 30), '2026-12-07T02:30:00.000Z');
  for (const bad of ['tomorrow', '2026-12-07', '2030-01-01T00:00:00Z', '2026-13-40T99:99:00Z', 12345]) assert.equal(cleanTime(bad, NOW, 30), null, String(bad));
});

test('GATE: injection fails — a hostile provider never gets markup, scripts, bad links or prototype keys through', () => {
  const cal = parseCalendar(hostilePayload('calendar', NOW), NOW)!;
  const views = parseViews(hostilePayload('views', NOW), NOW)!;
  const news = parseNews(hostilePayload('news', NOW), NOW, ['news.example.com'])!;
  assert.ok(cal.rejected >= 3 && views.rejected >= 1 && news.rejected >= 0);
  const texts = [...ALL_TEXT(cal.items), ...ALL_TEXT(views.items), ...ALL_TEXT(news.items)];
  assert.ok(texts.length > 20);
  for (const s of texts) {
    assert.doesNotMatch(s, /<\s*\/?\s*(script|img|svg|a|b|iframe)\b/i, s);
    assert.doesNotMatch(s, /javascript:|data:text|onerror\s*=|onload\s*=/i, s);
    assert.doesNotMatch(s, /[\u202A-\u202E\u2066-\u2069\u200B\u0000-\u0008]/, s);
    assert.ok([...s].length <= LIMITS.summary, 'length cap');
  }
  // Links: only https on the allowed host survive (the hostile feed sends none that qualify).
  assert.deepEqual(news.items.filter((n) => n.url).map((n) => n.url), []);
  // Figures that were markup or junk are dropped, not shown.
  assert.ok(cal.items.every((e) => e.actual === null && e.forecast === null && e.previous === null));
  // Price levels with junk are dropped; only real numbers remain.
  assert.ok(views.items.every((v) => v.entry === null && v.stop === null && v.targets.every((t) => /^\d+(\.\d+)?$/.test(t))));
  // News tags only for instruments we offer.
  assert.ok(news.items.every((n) => n.symbols.every((s) => s === 'EURUSD')));
  // The "__proto__" keys polluted nothing.
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal((Object.prototype as Record<string, unknown>).polluted, undefined);
  // The SQL-looking title is plain text (it is never put into SQL anywhere).
  assert.ok(cal.items.some((e) => e.title === "'; DROP TABLE users; --"));
});

test('parsers: not-a-list is refused; duplicates and bad items dropped; limits applied', () => {
  for (const bad of [null, 'x', 5, { items: 'x' }, {}]) assert.equal(parseCalendar(bad, NOW), null);
  const t = new Date(NOW).toISOString();
  const ev = { id: 'a', time: t, country: 'us', currency: 'usd', title: 'CPI', importance: 3 };
  const p = parseCalendar({ items: [ev, ev, { ...ev, id: 'b', importance: 'urgent' }] }, NOW)!;
  assert.deepEqual(p.items.map((e) => [e.id, e.country, e.importance]), [['a', 'US', 'high']]);
  assert.equal(p.rejected, 2);
  const many = Array.from({ length: 5_000 }, (_, i) => ({ ...ev, id: `e${i}` }));
  assert.equal(parseCalendar(many, NOW)!.items.length, LIMITS.calendarItems);
});

test('demo provider: realistic content passes every check', async () => {
  const p = new DemoInsightProvider({ now: () => NOW });
  const cal = parseCalendar(await p.fetch('calendar'), NOW)!;
  const views = parseViews(await p.fetch('views'), NOW)!;
  const news = parseNews(await p.fetch('news'), NOW, HOSTS)!;
  assert.equal(cal.rejected + views.rejected + news.rejected, 0);
  assert.ok(cal.items.length > 40 && views.items.length === 6 && news.items.length === 18);
  assert.ok(news.items.every((n) => n.url?.startsWith('https://news.example.com/')));
  assert.ok(cal.items.some((e) => e.actual) && cal.items.some((e) => !e.actual)); // past events have results
});

/** A provider we control, to play outages. */
class Fake implements InsightProvider {
  readonly name = 'fake';
  mode: 'ok' | 'down' | 'slow' | 'junk' | 'empty' = 'ok';
  calls = 0;
  async fetch(feed: Feed): Promise<unknown> {
    this.calls++;
    if (this.mode === 'down') throw new Error('down');
    if (this.mode === 'slow') await new Promise((r) => setTimeout(r, 200));
    if (this.mode === 'junk') return '<html>502 Bad Gateway</html>';
    if (this.mode === 'empty') return [{ title: '<script>x</script>' }];
    return new DemoInsightProvider({ now: () => clock }).fetch(feed);
  }
}
let clock = NOW;

test('GATE: provider outage handled — live, then stale with the last good content, then down; never an error', async () => {
  clock = NOW;
  const fake = new Fake();
  const svc = new InsightService({ provider: fake, linkHosts: HOSTS, now: () => clock, timeoutMs: 50 });
  const f = parseCalendarFilter({ period: 'week' });
  const first = await svc.calendar(f);
  assert.equal(first.status, 'live');
  assert.ok(first.items.length > 0);
  const n = first.items.length;

  // Shared cache: many viewers inside the fresh window = no new provider calls.
  const calls = fake.calls;
  await Promise.all(Array.from({ length: 50 }, () => svc.calendar(f)));
  assert.equal(fake.calls, calls);

  // Provider goes down: after the fresh window the old content is shown as stale.
  fake.mode = 'down';
  clock += 6 * 60_000;
  const stale = await svc.calendar(f);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.items.length, n);

  // Broken answers (HTML error page, all-junk list) never replace good content.
  for (const m of ['junk', 'empty'] as const) {
    fake.mode = m; clock += 31_000;
    const s = await svc.calendar(f);
    assert.equal(s.status, 'stale'); assert.equal(s.items.length, n);
  }

  // Slow provider: the timeout stops the wait; still stale, page answers quickly.
  fake.mode = 'slow'; clock += 120_000;
  const t0 = Date.now();
  assert.equal((await svc.calendar(f)).status, 'stale');
  assert.ok(Date.now() - t0 < 180);

  // Circuit breaker is open now: further views do not call the provider at all.
  fake.mode = 'down';
  const before = fake.calls;
  // Inside the breaker's one-minute pause: 30 viewers over 55 seconds, zero provider calls.
  for (let i = 0; i < 30; i++) { clock += 1_833; await svc.calendar(f); }
  assert.equal(fake.calls - before, 0, 'breaker holds calls back');
  // After the pause, exactly one test call is allowed (it fails, the breaker closes again for a minute).
  clock += 31_000; await svc.calendar(f); await svc.calendar(f);
  assert.equal(fake.calls - before, 1);

  // After 24 hours without a good answer: down, no items, still no exception.
  clock += 25 * 3_600_000;
  const down = await svc.calendar(f);
  assert.equal(down.status, 'down'); assert.equal(down.items.length, 0);

  // Recovery: the provider comes back, content is live again.
  fake.mode = 'ok'; clock += 120_000;
  assert.equal((await svc.calendar(f)).status, 'live');
});

test('GATE: never-reachable provider shows "down" on every feed without throwing', async () => {
  const fake = new Fake(); fake.mode = 'down';
  const svc = new InsightService({ provider: fake, linkHosts: HOSTS, now: () => NOW });
  assert.equal((await svc.calendar(parseCalendarFilter({}))).status, 'down');
  assert.equal((await svc.views(null)).status, 'down');
  assert.equal((await svc.news(null)).status, 'down');
});

test('views and news filters; calendar filter and periods', async () => {
  clock = NOW;
  const svc = new InsightService({ provider: new Fake(), linkHosts: HOSTS, now: () => clock });
  const v = await svc.views(null);
  assert.equal(new Set(v.items.map((x) => x.symbol)).size, v.items.length);
  assert.ok((await svc.views('XAUUSD')).items.every((x) => x.symbol === 'XAUUSD'));
  assert.ok((await svc.news('BTCUSD')).items.every((x) => x.symbols.includes('BTCUSD')));
  assert.equal(parseSymbol("EURUSD' OR 1=1"), null);
  assert.equal(parseSymbol('EURUSD'), 'EURUSD');
  assert.deepEqual(parseCalendarFilter({ period: 'week', imp: 'high,<x>,high', country: 'US' }), { period: 'week', importance: ['high'], country: 'US' });
  assert.deepEqual(parseCalendarFilter({ period: "today' --", imp: ['x'], country: 'usa' }), { period: 'today', importance: ['low', 'medium', 'high'], country: null });
  const [a, b] = periodRange('week', NOW); // 2026-12-07 is a Monday
  assert.equal(new Date(a).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(b - a, 7 * 86_400_000);
  const high = await svc.calendar({ period: 'week', importance: ['high'], country: null });
  assert.ok(high.items.every((e) => e.importance === 'high' && Date.parse(e.time) >= a && Date.parse(e.time) < b));
});

/* ---------------- HTTPS adapter ---------------- */
const res = (body: string, init: { status?: number; type?: string; length?: string } = {}) =>
  new Response(body, { status: init.status ?? 200, headers: { 'content-type': init.type ?? 'application/json', ...(init.length ? { 'content-length': init.length } : {}) } });

test('HTTPS provider: https only, key sent, no redirects, JSON only, size cap, timeout', async () => {
  assert.throws(() => new HttpInsightProvider({ baseUrl: 'http://vendor.example/api' }), /https/);
  let seen: { url: string; init: RequestInit } | null = null;
  const ok = new HttpInsightProvider({ baseUrl: 'https://vendor.example/api', apiKey: 'k123', fetchImpl: (async (url: URL, init: RequestInit) => { seen = { url: String(url), init }; return res('[1,2]'); }) as unknown as typeof fetch });
  assert.deepEqual(await ok.fetch('news'), [1, 2]);
  assert.equal(seen!.url, 'https://vendor.example/api/news');
  assert.equal(seen!.init.redirect, 'error');
  assert.equal((seen!.init.headers as Record<string, string>).authorization, 'Bearer k123');
  const mk = (r: () => Response | Promise<Response>, extra: Partial<{ maxBytes: number; timeoutMs: number }> = {}) =>
    new HttpInsightProvider({ baseUrl: 'https://vendor.example/', fetchImpl: (async () => r()) as unknown as typeof fetch, ...extra });
  await assert.rejects(mk(() => res('nope', { status: 500 })).fetch('news'), /500/);
  await assert.rejects(mk(() => res('<html>', { type: 'text/html' })).fetch('news'), /JSON/);
  await assert.rejects(mk(() => res('[]', { length: '99999999' }), { maxBytes: 1000 }).fetch('news'), /too large/);
  await assert.rejects(mk(() => res(`[${'1,'.repeat(5000)}1]`), { maxBytes: 1000 }).fetch('news'), /too large/); // no/false length header
  await assert.rejects(mk(() => res('{bad json')).fetch('news'));
  // Real timeout through AbortSignal: a fetch that honours the signal. AbortSignal.timeout's timer does not keep Node
  // running; a real fetch's open socket does, so the fake holds a timer of its own until it is aborted.
  const slow = new HttpInsightProvider({ baseUrl: 'https://vendor.example/', timeoutMs: 30, fetchImpl: ((_u: URL, init: RequestInit) => new Promise((_r, rej) => {
    const socket = setTimeout(() => undefined, 10_000);
    init.signal!.addEventListener('abort', () => { clearTimeout(socket); rej(init.signal!.reason); });
  })) as unknown as typeof fetch });
  await assert.rejects(slow.fetch('news'));
});

test('calendar days follow the customer\'s local day (Dhaka, UTC+6), so "Today" matches the times on screen', () => {
  const at = Date.parse('2026-12-07T19:30:00Z'); // 01:30 on 8 Dec in Dhaka
  const [a, b] = periodRange('today', at, 360);
  assert.equal(new Date(a).toISOString(), '2026-12-07T18:00:00.000Z'); // 00:00 Dhaka, 8 Dec
  assert.equal(b - a, 86_400_000);
  const [w] = periodRange('week', at, 360); // 8 Dec 2026 is a Tuesday in Dhaka → week starts Monday 7 Dec 00:00 Dhaka
  assert.equal(new Date(w).toISOString(), '2026-12-06T18:00:00.000Z');
  assert.deepEqual(periodRange('today', at, 99_999), periodRange('today', at, 14 * 60)); // silly offsets are clamped
});

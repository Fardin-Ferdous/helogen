/**
 * Performance on a real PostgreSQL database: own accounts only, exact maths, history pages, CSV, database rules.
 * Tests named "GATE:" are counted by the Phase 7 gate.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { testDb, newUser, pool, type TestDb } from '../../money/test/db.ts';
import { PerformanceRepo, PerformanceService, summarise, winRateBp, lots, curve, csvCell, encodeCursor, decodeCursor, netOf, parseRange, groupEquity, type Deal } from '../src/performance.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const NOW = Date.parse('2026-12-07T10:00:00Z');
const svc = () => new PerformanceService(new PerformanceRepo(db!.query), () => NOW);

async function account(userId: string, kind: 'real' | 'demo', currency = 'USD'): Promise<string> {
  const r = await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, demo_balance_minor, server)
    VALUES ($1, $2, $3, 'standard', 'mt5', $4, 500, 'scrypt$1$x', $5, 'Helogen-Test') RETURNING id`,
    [userId, String(10_000_000 + randomInt(89_999_999)), kind, currency, kind === 'demo' ? '1000000' : null]);
  return String(r[0]!.id);
}

let ticket = 1;
type NewDeal = Partial<Omit<Deal, 'id'>> & { accountId: string; closedAt: Date };
async function insertDeals(deals: NewDeal[], source: 'demo_sim' | 'trading_server' = 'trading_server'): Promise<void> {
  // Many rows per statement (one round trip per 200 deals).
  for (let i = 0; i < deals.length; i += 200) {
    const chunk = deals.slice(i, i + 200);
    const params: unknown[] = [];
    const rows = chunk.map((d) => {
      const v = [d.accountId, d.ticket ?? String(ticket++), d.symbol ?? 'EURUSD', d.side ?? 'buy', d.volumeCentilots ?? 10, d.digits ?? 5, String(d.openPricePoints ?? 108_000n), String(d.closePricePoints ?? 108_100n),
        new Date(d.closedAt.getTime() - 3_600_000), d.closedAt, String(d.profitMinor ?? 0n), String(d.commissionMinor ?? 0n), String(d.swapMinor ?? 0n), String(d.swapSavedMinor ?? 0n), d.currency ?? 'USD', source];
      const base = params.length;
      params.push(...v);
      return `(${v.map((_, k) => `$${base + k + 1}`).join(',')})`;
    });
    await db!.raw(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, swap_minor, swap_saved_minor, currency, source) VALUES ${rows.join(',')} RETURNING id`, params);
  }
}
const daysAgo = (n: number, h = 12) => new Date(Math.floor(NOW / 86_400_000) * 86_400_000 - n * 86_400_000 + h * 3_600_000);

test('helpers: lots, win rate, curve, CSV cells, cursors', () => {
  assert.equal(lots(1234n), '12.34'); assert.equal(lots(5), '0.05');
  assert.equal(winRateBp({ wins: 1, deals: 3 }), 3333); assert.equal(winRateBp({ wins: 0, deals: 0 }), 0);
  assert.deepEqual(curve([{ day: 'a', netMinor: 5n, deals: 1 }, { day: 'b', netMinor: -7n, deals: 1 }]).map((x) => x.valueMinor), [5n, -2n]);
  assert.equal(csvCell('-12.50'), '-12.50'); // numbers stay numbers
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('-2+3'), "'-2+3");
  const c = encodeCursor({ closedAt: new Date(NOW), id: '42' });
  assert.deepEqual(decodeCursor(c), { closedAt: new Date(NOW), id: '42' });
  for (const bad of ['', 'x'.repeat(100), "' OR 1=1 --", Buffer.from('2026-01-01|1; DROP').toString('base64url'), Buffer.from(`${new Date(NOW).toISOString()}|1 OR 1=1`).toString('base64url'), 5, null]) assert.equal(decodeCursor(bad), null);
});

test('GATE: no cross-user access — another customer\'s account id, a made-up id or an injection string shows nothing', { skip: skip() }, async () => {
  const alice = await newUser(db!.raw); const bob = await newUser(db!.raw);
  const a1 = await account(alice.id, 'real');
  const b1 = await account(bob.id, 'real');
  await insertDeals([{ accountId: a1, closedAt: daysAgo(1), profitMinor: 500n }, { accountId: b1, closedAt: daysAgo(1), profitMinor: 99_999n }]);
  const s = svc();
  for (const q of [{ account: b1 }, { account: '00000000-0000-4000-8000-000000000000' }, { account: "' OR '1'='1" }, { account: `${a1}' OR 1=1 --` }]) {
    assert.deepEqual(await s.overview(alice.id, q), { ok: false, reason: 'not_found' }, q.account);
    assert.deepEqual(await s.orders(alice.id, q), { ok: false, reason: 'not_found' });
    assert.deepEqual(await s.csv(alice.id, q), { ok: false, reason: 'not_found' });
  }
  // "All accounts" for Alice never includes Bob's deal.
  const all = await s.overview(alice.id, {});
  assert.ok(all.ok); assert.equal(all.summary.netMinor, 500n); assert.equal(all.summary.deals, 1);
  // Even if the service were bypassed, the SQL itself refuses: Bob's account id with Alice's user id returns nothing.
  const repo = new PerformanceRepo(db!.query);
  const leak = await repo.deals({ userId: alice.id, accountIds: [b1], currency: 'USD', from: daysAgo(30), to: new Date(NOW + 86_400_000), symbol: null }, 50, null);
  assert.equal(leak.length, 0);
  // A customer with no accounts gets a clear answer, not an error.
  const carol = await newUser(db!.raw);
  assert.deepEqual(await s.overview(carol.id, {}), { ok: false, reason: 'no_accounts' });
});

test('GATE: maths exact — database summary and daily totals equal an independent sum over 3,000 random deals', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const acc = [await account(u.id, 'real'), await account(u.id, 'demo')];
  const deals: (NewDeal & { profitMinor: bigint; commissionMinor: bigint; swapMinor: bigint; swapSavedMinor: bigint; volumeCentilots: number })[] = [];
  for (let i = 0; i < 3_000; i++) {
    const big = i % 97 === 0; // a few very large deals near the limits
    deals.push({
      accountId: acc[i % 2]!, closedAt: daysAgo(randomInt(0, 29), randomInt(0, 24)), symbol: ['EURUSD', 'XAUUSD', 'BTCUSD'][i % 3]!,
      profitMinor: BigInt(randomInt(-5_000_000, 5_000_001)) * (big ? 20_000n : 1n), commissionMinor: -BigInt(randomInt(0, 2_000)),
      swapMinor: BigInt(randomInt(-500, 501)), swapSavedMinor: BigInt(randomInt(0, 300)), volumeCentilots: big ? 100_000 : randomInt(1, 5_000),
    });
  }
  deals.push({ accountId: acc[0]!, closedAt: daysAgo(2), profitMinor: 0n, commissionMinor: 0n, swapMinor: 0n, swapSavedMinor: 0n, volumeCentilots: 1 }); // break-even
  deals.push({ accountId: acc[0]!, closedAt: daysAgo(40), profitMinor: 777n, commissionMinor: 0n, swapMinor: 0n, swapSavedMinor: 0n, volumeCentilots: 1 }); // outside 30 days
  await insertDeals(deals);
  const inRange = deals.filter((d) => d.closedAt.getTime() >= daysAgo(29, 0).getTime());
  const expected = summarise(inRange.map((d, i) => ({ ...d, id: String(i), ticket: '', symbol: d.symbol ?? 'EURUSD', side: 'buy', digits: 5, openPricePoints: 1n, closePricePoints: 1n, openedAt: d.closedAt, currency: 'USD' })));
  const o = await svc().overview(u.id, { period: '30d' });
  assert.ok(o.ok);
  assert.deepEqual(o.summary, expected);
  assert.equal(o.summary.deals, 3_001);
  assert.equal(o.summary.wins + o.summary.losses, 3_000); // the break-even deal is neither
  // Daily totals add up to the summary exactly, every day of the period is present, and the curve ends at the net result.
  assert.equal(o.days.length, 30);
  assert.equal(o.days.reduce((a, d) => a + d.netMinor, 0n), o.summary.netMinor);
  assert.equal(o.days.reduce((a, d) => a + d.deals, 0), 3_001);
  for (const d of o.days) {
    const own = inRange.filter((x) => x.closedAt.toISOString().slice(0, 10) === d.day).reduce((a, x) => a + netOf(x), 0n);
    assert.equal(d.netMinor, own, d.day);
  }
  assert.equal(curve(o.days).at(-1)!.valueMinor, o.summary.netMinor);
  // One account at a time, and one instrument at a time, also add up.
  const one = await svc().overview(u.id, { account: acc[1]!, period: '30d' });
  assert.ok(one.ok);
  assert.equal(one.summary.netMinor, inRange.filter((d) => d.accountId === acc[1]).reduce((a, d) => a + netOf(d), 0n));
  const gold = await svc().overview(u.id, { symbol: 'XAUUSD', period: '30d' });
  assert.ok(gold.ok && gold.filter.symbol === 'XAUUSD');
  assert.equal(gold.summary.netMinor, inRange.filter((d) => d.symbol === 'XAUUSD').reduce((a, d) => a + netOf(d), 0n));
  // Same maths for the 7-day period.
  const week = await svc().overview(u.id, { period: '7d' });
  assert.ok(week.ok);
  assert.equal(week.summary.netMinor, deals.filter((d) => d.closedAt.getTime() >= daysAgo(6, 0).getTime()).reduce((a, d) => a + netOf(d), 0n));
});

test('currencies are never mixed; unknown filters fall back to defaults', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const usd = await account(u.id, 'real', 'USD'); const eur = await account(u.id, 'real', 'EUR');
  await insertDeals([{ accountId: usd, closedAt: daysAgo(1), profitMinor: 100n }, { accountId: eur, closedAt: daysAgo(1), profitMinor: 9_000n, currency: 'EUR' }]);
  const s = svc();
  const def = await s.overview(u.id, { period: '1y; DROP', currency: 'XXX', symbol: '<script>' });
  assert.ok(def.ok);
  assert.deepEqual([def.filter.currency, def.filter.period, def.filter.symbol, def.summary.netMinor], ['USD', '30d', null, 100n]);
  const e = await s.overview(u.id, { currency: 'EUR' });
  assert.ok(e.ok && e.summary.netMinor === 9_000n && e.currencies.join() === 'EUR,USD');
  const viaAccount = await s.overview(u.id, { account: eur, currency: 'USD' }); // the account decides the currency
  assert.ok(viaAccount.ok && viaAccount.filter.currency === 'EUR');
});

test('order history: newest first, pages without gaps or repeats, tampered cursor starts over', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const a = await account(u.id, 'demo');
  const same = daysAgo(3);
  await insertDeals(Array.from({ length: 130 }, (_, i) => ({ accountId: a, closedAt: i < 20 ? same : daysAgo(i % 25, i % 24), profitMinor: BigInt(i) })), 'demo_sim');
  const s = svc();
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await s.orders(u.id, { period: '30d', cursor });
    assert.ok(r.ok);
    seen.push(...r.deals.map((d) => d.id));
    for (let i = 1; i < r.deals.length; i++) {
      const p: Deal = r.deals[i - 1]!; const c: Deal = r.deals[i]!;
      assert.ok(p.closedAt > c.closedAt || (p.closedAt.getTime() === c.closedAt.getTime() && BigInt(p.id) > BigInt(c.id)));
    }
    if (!r.next) break;
    cursor = r.next;
  }
  assert.equal(seen.length, 130); assert.equal(new Set(seen).size, 130);
  const bad = await s.orders(u.id, { cursor: "x' OR 1=1" });
  assert.ok(bad.ok && bad.deals.length === 50); // ignored, first page
});

test('CSV: own deals only, numbers stay numbers, formula text neutralised', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const a = await account(u.id, 'demo');
  await insertDeals([{ accountId: a, closedAt: daysAgo(1), profitMinor: -1_250n, commissionMinor: -70n, volumeCentilots: 150, openPricePoints: 108_123n, closePricePoints: 108_001n }], 'demo_sim');
  const r = await svc().csv(u.id, { period: '7d' });
  assert.ok(r.ok);
  const [head, row] = r.csv.trim().split('\r\n');
  assert.match(head!, /^Closed \(UTC\),Opened \(UTC\),Account,Ticket,Symbol,Side,Lots/);
  assert.match(row!, /,EURUSD,buy,1\.50,1\.08123,1\.08001,-12\.50,-0\.70,0\.00,-13\.20,USD$/);
});

test('database: test trades only on demo accounts, currency must match, history cannot be changed', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const real = await account(u.id, 'real'); const demo = await account(u.id, 'demo');
  await assert.rejects(insertDeals([{ accountId: real, closedAt: daysAgo(1) }], 'demo_sim'), /only allowed on demo accounts/);
  await assert.rejects(insertDeals([{ accountId: demo, closedAt: daysAgo(1), currency: 'EUR' }], 'demo_sim'), /must match the account currency/);
  await assert.rejects(insertDeals([{ accountId: demo, closedAt: daysAgo(1), commissionMinor: 5n }], 'demo_sim'), /check/i);
  await assert.rejects(insertDeals([{ accountId: demo, closedAt: daysAgo(1), profitMinor: 10n ** 12n }], 'demo_sim'), /check/i);
  await insertDeals([{ accountId: demo, closedAt: daysAgo(1), ticket: '777' }], 'demo_sim');
  await assert.rejects(insertDeals([{ accountId: demo, closedAt: daysAgo(1), ticket: '777' }], 'demo_sim'), /duplicate|unique/i);
  await assert.rejects(db!.raw(`UPDATE trade_deals SET profit_minor = 1000000 WHERE trading_account_id = $1 RETURNING id`, [demo]), /append-only/);
  await assert.rejects(db!.raw(`DELETE FROM trade_deals WHERE trading_account_id = $1 RETURNING id`, [demo]), /append-only/);
  // TRUNCATE cannot run through the test adapter; check the guard trigger is installed instead.
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'trade_deals_no_truncate' AND tgenabled = 'O'`, []))[0]!.n, 1);
});

test('many customers reading at once get only their own numbers', { skip: skip() }, async () => {
  const users = await Promise.all(Array.from({ length: 8 }, () => newUser(db!.raw)));
  const accs = await Promise.all(users.map((u) => account(u.id, 'demo')));
  await insertDeals(accs.flatMap((a, i) => Array.from({ length: 25 }, () => ({ accountId: a, closedAt: daysAgo(randomInt(0, 6)), profitMinor: BigInt(i + 1) * 100n }))), 'demo_sim');
  const s = svc();
  const res = await pool(users.flatMap((u, i) => Array.from({ length: 5 }, () => async () => [i, await s.overview(u.id, { period: '7d' })] as const)), 20);
  for (const [i, o] of res) { assert.ok(o.ok); assert.equal(o.summary.netMinor, BigInt(i + 1) * 100n * 25n); }
});

test('development test trades: reproducible, pass every database rule, show up in the summary', { skip: skip() }, async () => {
  const { simulateDeals } = await import('../src/simulate.ts');
  const u = await newUser(db!.raw);
  const types = ['standard', 'raw', 'zero', 'pro'];
  for (const type of types) {
    const a = await account(u.id, 'demo');
    const sim = simulateDeals(a, type, NOW, { count: 60, days: 25 });
    assert.deepEqual(sim, simulateDeals(a, type, NOW, { count: 60, days: 25 }));
    await insertDeals(sim.map((d) => ({ ...d, accountId: a, ticket: String(d.ticket), currency: 'USD' })), 'demo_sim');
    if (type === 'standard') assert.ok(sim.every((d) => d.swapMinor === 0n));
    if (type === 'raw') assert.ok(sim.every((d) => d.commissionMinor < 0n));
  }
  const o = await svc().overview(u.id, { period: '30d' });
  assert.ok(o.ok && o.summary.deals === 240);
});

test('real-only filter: demo accounts and their deals are left out, even when asked for by id', { skip: skip() }, async () => {
  const u = (await newUser(db!.query)).id;
  const real = await account(u, 'real');
  const demo = await account(u, 'demo');
  await insertDeals([{ accountId: real, closedAt: new Date(NOW - 86_400_000), profitMinor: 500n }]);
  await insertDeals([{ accountId: demo, closedAt: new Date(NOW - 86_400_000), profitMinor: 9_000n }], 'demo_sim');
  const only = new PerformanceService(new PerformanceRepo(db!.query), () => NOW, (a) => a.kind === 'real');
  const o = await only.overview(u, { period: '30d' });
  assert.ok(o.ok);
  assert.deepEqual(o.accounts.map((a) => a.id), [real]);
  assert.equal(o.summary.netMinor, 500n);
  const asked = await only.overview(u, { period: '30d', account: demo });
  assert.equal(asked.ok, false);
  assert.equal(!asked.ok && asked.reason, 'not_found');
});

test('performance grouping: weeks start Monday, months and years add up, sums stay exact', async () => {
  const { bucketOf, groupDays, DEFAULT_BY } = await import('../src/performance.ts');
  assert.equal(bucketOf('2026-12-13', 'week'), '2026-12-07'); // Sunday → Monday before
  assert.equal(bucketOf('2026-12-07', 'week'), '2026-12-07');
  assert.equal(bucketOf('2026-12-13', 'month'), '2026-12-01');
  assert.equal(bucketOf('2026-12-13', 'year'), '2026-01-01');
  assert.equal(bucketOf('2026-12-13', 'day'), '2026-12-13');
  const days = [
    { day: '2026-11-30', netMinor: 100n, deals: 1, volumeCentilots: 10n },
    { day: '2026-12-01', netMinor: -40n, deals: 2, volumeCentilots: 5n },
    { day: '2026-12-13', netMinor: 9_007_199_254_740_993n, deals: 1, volumeCentilots: 1n },
  ];
  assert.deepEqual(groupDays(days, 'month').map((d) => [d.day, d.netMinor, d.deals, d.volumeCentilots]), [['2026-11-01', 100n, 1, 10n], ['2026-12-01', 9_007_199_254_740_953n, 3, 6n]]);
  assert.deepEqual(groupDays(days, 'week').map((d) => d.day), ['2026-11-30', '2026-12-07']);
  assert.equal(groupDays(days, 'year').length, 1);
  assert.equal(DEFAULT_BY['365d'], 'month');
});

test('performance grouping abuse: odd day strings are kept as they are, an unknown grouping falls back to the period default', async () => {
  const { bucketOf, PerformanceService } = await import('../src/performance.ts');
  assert.equal(bucketOf('not-a-day', 'month'), 'not-a-day');
  const repo = { accounts: async () => [{ id: '11111111-1111-4111-8111-111111111111', number: '1', kind: 'real', typeId: 's', currency: 'USD', status: 'active', nickname: '' }], symbols: async () => [], summary: async () => ({ deals: 0, wins: 0, losses: 0, netMinor: 0n, grossProfitMinor: 0n, grossLossMinor: 0n, commissionMinor: 0n, swapMinor: 0n, swapSavedMinor: 0n, volumeCentilots: 0n, bestMinor: null, worstMinor: null, noCommissionDeals: 0 }), daily: async () => [], equityDays: async () => [] };
  const svc = new PerformanceService(repo as never, () => Date.UTC(2026, 11, 13));
  for (const by of ['hour', '<x>', '', 'WEEK']) { const o = await svc.overview('u', { period: '90d', by }); assert.ok(o.ok); assert.equal(o.filter.by, 'week', by); }
  const y = await svc.overview('u', { period: '1d', by: 'year' }); assert.ok(y.ok); assert.equal(y.filter.by, 'year'); assert.equal(y.days.length, 1);
});

test('date range: whole UTC days, start before end, not in the future, junk ignored', () => {
  const now = Date.parse('2026-12-13T15:00:00Z');
  const r = parseRange('2026-12-01', '2026-12-13', now);
  assert.ok(r);
  assert.equal(r.from.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(r.to.toISOString(), '2026-12-14T00:00:00.000Z', 'the end day counts in full');
  assert.equal(parseRange('2026-12-05', '2026-12-05', now)?.to.toISOString(), '2026-12-06T00:00:00.000Z', 'one day');
  for (const [a, b] of [['2026-12-10', '2026-12-01'], ['2026-12-01', '2026-12-14'], ['1999-12-31', '2026-01-01'], ['2026-02-30', '2026-03-01'],
    ['2026-1-01', '2026-12-01'], ["2026-12-01' OR 1=1", '2026-12-02'], [undefined, '2026-12-01'], [20261201, '2026-12-02'], ['2026-12-01T00:00', '2026-12-02']] as const) {
    assert.equal(parseRange(a, b, now), null, `${String(a)}..${String(b)}`);
  }
});

test('order history range: only deals in the chosen days; "all" reaches back to the first trade; open positions are own only', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const other = await newUser(db!.raw);
  const a = await account(u.id, 'demo');
  const b = await account(other.id, 'demo');
  await insertDeals([{ accountId: a, closedAt: daysAgo(2) }, { accountId: a, closedAt: daysAgo(10) }, { accountId: a, closedAt: daysAgo(400) }], 'demo_sim');
  const day = (n: number) => daysAgo(n).toISOString().slice(0, 10);
  const s = svc();
  const inRange = await s.orders(u.id, { account: a, from: day(3), to: day(1) });
  assert.ok(inRange.ok); assert.equal(inRange.deals.length, 1);
  const all = await s.orders(u.id, { account: a, period: 'all' });
  assert.ok(all.ok); assert.equal(all.deals.length, 3, 'all time includes the 400-day-old deal');
  const bad = await s.orders(u.id, { account: a, from: day(1), to: day(3) });
  assert.ok(bad.ok); assert.equal(bad.deals.length, 2, 'a reversed range is ignored: the default 30 days');
  const pos = async (acct: string, user: string) => db!.raw(`INSERT INTO positions (user_id, trading_account_id, account_kind, currency, symbol, side, volume_centilots, digits, contract_size, open_price_points, open_quote_ts, margin_minor, open_rate, open_key, opened_at)
    VALUES ($1, $2, 'demo', 'USD', 'EURUSD', 'buy', 10, 5, 100000, 108000, 0, 100, '1', $3, $4)`, [user, acct, `test-open-${acct}-${randomInt(1e9)}`, daysAgo(1)]);
  await pos(a, u.id); await pos(b, other.id);
  const mine = await s.open(u.id, { account: a, period: 'all' });
  assert.ok(mine.ok); assert.equal(mine.positions.length, 1); assert.equal(mine.positions[0]!.accountId, a);
  const theirs = await s.open(u.id, { account: b, period: 'all' });
  assert.deepEqual(theirs, { ok: false, reason: 'not_found' }, "another customer's account shows nothing");
  const repo = new PerformanceRepo(db!.query);
  assert.equal((await repo.openPositions(u.id, [b], new Date(0), new Date(NOW + 86_400_000))).length, 0, 'SQL checks the owner too');
});

test('equity chart: last saved day per group, own accounts and one currency only, nothing made up', { skip: skip() }, async () => {
  const u = await newUser(db!.raw);
  const other = await newUser(db!.raw);
  const a = await account(u.id, 'demo');
  const e = await account(u.id, 'demo', 'EUR');
  const b = await account(other.id, 'demo');
  const save = (acct: string, day: Date, eq: number, cur = 'USD') => db!.raw(`INSERT INTO equity_snapshots (trading_account_id, day, equity_minor, balance_minor, currency) VALUES ($1, $2, $3, $3, $4)`, [acct, day.toISOString().slice(0, 10), eq, cur]);
  await save(a, daysAgo(5), 100_000); await save(a, daysAgo(2), 101_500); await save(e, daysAgo(2), 9_999, 'EUR'); await save(b, daysAgo(2), 7_777_777);
  const o = await svc().overview(u.id, { period: '30d' });
  assert.ok(o.ok);
  assert.deepEqual(o.equity.map((d) => [d.day, d.equityMinor]), [[daysAgo(5).toISOString().slice(0, 10), 100_000n], [daysAgo(2).toISOString().slice(0, 10), 101_500n]], 'only USD, only mine');
  const theirs = await svc().overview(u.id, { account: b, period: '30d' });
  assert.equal(theirs.ok, false);
  await assert.rejects(db!.raw(`INSERT INTO equity_snapshots (trading_account_id, day, equity_minor, balance_minor, currency) VALUES ($1, '2026-12-01', 1, 1, 'usd')`, [a]), 'bad currency refused');
});

test('groupEquity keeps the last day of each group', () => {
  const g = groupEquity([{ day: '2026-12-09', equityMinor: 3n, balanceMinor: 3n }, { day: '2026-12-01', equityMinor: 1n, balanceMinor: 1n }, { day: '2026-11-30', equityMinor: 9n, balanceMinor: 9n }], 'month');
  assert.deepEqual(g.map((d) => [d.day, d.equityMinor]), [['2026-11-01', 9n], ['2026-12-01', 3n]]);
});

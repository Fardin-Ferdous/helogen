/**
 * IB report (Step 22): per partner, clients, traders, lots and broker income from real-account deals in the range,
 * commission earned, held and paid, client cost; date range checked; CSV formula-safe and without client details.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService } from '../src/growth.ts';
import { cleanIbFilter, ibReport, ibReportCsv } from '../src/ib-report.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(6).toString('hex');

test('date range is checked', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.deepEqual(cleanIbFilter({}, now), { from: '2026-11-13', to: '2026-12-12', status: 'active' });
  assert.deepEqual(cleanIbFilter({ from: '2026-12-10', to: '2026-12-01', status: 'all' }, now), { from: '2026-12-01', to: '2026-12-10', status: 'all' });
  assert.deepEqual(cleanIbFilter({ from: '2026-02-30', to: "2026'; --12", status: 'x' }, now), { from: '2026-11-13', to: '2026-12-12', status: 'active' });
  assert.deepEqual(cleanIbFilter({ from: '2024-01-01', to: '2026-12-01' }, now), { from: '2026-11-13', to: '2026-12-12', status: 'active' }, 'too long');
  assert.deepEqual(cleanIbFilter({ from: ['2026-12-01', 'x'], to: '2026-12-02', status: 'suspended' }, now), { from: '2026-12-01', to: '2026-12-02', status: 'suspended' });
});

test('IB report on PostgreSQL', { skip: skip() }, async () => {
  const g = new GrowthService({ repo: new GrowthRepo(db!.query), ledger: new LedgerRepo(db!.query), compliance: { allowance: async () => ({ withdraw: 'ok' as const }) } });
  const s = { id: String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'C', '{compliance}', 'active') RETURNING id`, [`c${key()}@helogen.test`])).id) };
  const partner = async (rate: string) => {
    const id = (await newUser(db!.raw)).id;
    assert.ok((await g.applyPartner({ userId: id, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
    assert.ok(await g.decidePartner(s, id, 'approve', rate));
    return { id, code: await g.inviteCode(id) };
  };
  const a = await partner('10'), b = await partner('5');
  const client = async (code: string) => String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code) VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2) RETURNING id`, [`f${key()}@example.com`, code])).id);
  const c1 = await client(a.code), c2 = await client(a.code), c3 = await client(b.code);
  await g.runEngine();
  // Linked; now make them older than their deals (a deal counts only when opened after the client joined).
  await raw(`UPDATE users SET created_at = now() - interval '50 days' WHERE id = ANY($1::uuid[])`, [[c1, c2, c3]]);
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  const acct = async (u: string, kind: string) => String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor) VALUES ($1, $2, $3, 'standard', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen', CASE WHEN $3 = 'demo' THEN 0 END) RETURNING id`, [u, String(30_000_000 + Math.floor(Math.random() * 60_000_000)), kind])).id);
  const r1 = await acct(c1, 'real'), d2 = await acct(c2, 'demo'), r3 = await acct(c3, 'real');
  let t = 1;
  const deal = (ac: string, vol: number, commission: number, closedAgo: string) => raw(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, currency, source)
     VALUES ($1, $2, 'EURUSD', 'buy', $3, 5, 108000, 108100, now() - $5::interval - interval '1 hour', now() - $5::interval, 100, $4, 'USD', $6)`, [ac, t++, vol, -commission, closedAgo, ac === d2 ? 'demo_sim' : 'test_server']);
  await deal(r1, 100, 700, '1 hour');     // in range: 1.00 lot, 7.00 income
  await deal(r1, 50, 300, '40 days');     // closed before the range
  await deal(d2, 100, 0, '1 hour');       // demo: never counted
  await deal(r3, 200, 1000, '2 hours');   // partner b
  await g.runEngine();

  const f = cleanIbFilter({});
  const rep = await ibReport(db!.query, f);
  const ra = rep.rows.find((r) => r.partnerId === a.id)!, rb = rep.rows.find((r) => r.partnerId === b.id)!;
  assert.deepEqual([ra.clients, ra.newClients, ra.traders, ra.centilots, ra.incomeMinor, ra.ownMinor, ra.cpaMinor, ra.heldMinor, ra.paidMinor, ra.costMinor],
    [2, 2, 1, 100, 700n, 1500n, 0n, 1500n, 0n, 1500n], 'own commission includes the older deal, written in the range');
  assert.equal(ra.code, a.code);
  assert.deepEqual([rb.clients, rb.traders, rb.centilots, rb.incomeMinor, rb.ownMinor], [1, 1, 200, 1000n, 1000n]);
  assert.equal(rep.rows[0]!.partnerId, b.id, 'sorted by income');
  assert.equal(rep.totals.incomeMinor >= 1700n, true);

  // A range before anything happened has numbers of zero; status filters.
  const empty = await ibReport(db!.query, cleanIbFilter({ from: '2020-01-01', to: '2020-01-31' }));
  const ea = empty.rows.find((r) => r.partnerId === a.id)!;
  assert.deepEqual([ea.newClients, ea.traders, ea.centilots, ea.incomeMinor, ea.ownMinor, ea.heldMinor], [0, 0, 0, 0n, 0n, 1500n], 'held is as of now');
  assert.ok(await g.decidePartner(s, b.id, 'suspend', undefined, 'Paused while we check traffic quality.'));
  assert.equal((await ibReport(db!.query, { ...f, status: 'active' })).rows.some((r) => r.partnerId === b.id), false);
  assert.equal((await ibReport(db!.query, { ...f, status: 'suspended' })).rows.some((r) => r.partnerId === b.id), true);
  assert.equal((await ibReport(db!.query, { ...f, status: 'all' })).rows.length >= 2, true);

  // CSV: header, both partners, no client ids or emails, starts with a byte-order mark.
  const csv = await ibReportCsv(db!.query, { ...f, status: 'all' });
  assert.ok(csv.csv.startsWith('\ufeffpartner_id,invite_code,status'));
  assert.ok(csv.csv.includes(`${a.id},${a.code},active,,,2,2,1,1.00,7.00,15.00,0.00,0.00,15.00,0.00,15.00,-8.00,${f.from},${f.to}`), csv.csv);
  for (const c of [c1, c2, c3]) assert.equal(csv.csv.includes(c), false);
  assert.equal(csv.csv.includes('@'), false);
});

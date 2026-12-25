/**
 * Multi-level partners (Step 18): uplines set by staff (no loops, active uplines only, depth limit), level shares as
 * two-person settings, and upline commission written with the partner's own, paid through the ledger after 30 days.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, executedRequest, type TestDb } from '../../money/test/db.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService } from '../src/growth.ts';
import { ibLevelSections } from '../src/levels.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(6).toString('hex');
const audits: { action: string; target: string; details?: Record<string, unknown> }[] = [];
const growth = () => new GrowthService({ repo: new GrowthRepo(db!.query), ledger: new LedgerRepo(db!.query), compliance: { allowance: async () => ({ withdraw: 'ok' as const }) }, audit: async (_s, action, target, details) => { audits.push({ action, target, details }); } });

test('partner levels on PostgreSQL', { skip: skip() }, async () => {
  const g = growth();
  const s = { id: String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'C', '{compliance}', 'active') RETURNING id`, [`c${key()}@helogen.test`])).id) };
  const partner = async (approve = true) => {
    const id = (await newUser(db!.raw)).id;
    assert.ok((await g.applyPartner({ userId: id, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
    if (approve) assert.ok(await g.decidePartner(s, id, 'approve', '10'));
    return id;
  };
  const top = await partner(), mid = await partner(), low = await partner(), waiting = await partner(false);

  // Uplines: set by staff, audited; no self, no loop, active only, not deeper than the levels allowed (2 by default).
  assert.equal(await g.setUpline(s, mid, top), true);
  assert.deepEqual(audits.at(-1), { action: 'partner.upline', target: mid, details: { parentId: top } });
  assert.equal((await g.partnerStatus(mid))!.parentId, top);
  assert.match(String(await g.setUpline(s, top, mid)), /below this one/);
  assert.match(String(await g.setUpline(s, mid, mid)), /own upline/);
  assert.match(String(await g.setUpline(s, low, waiting)), /active partner/);
  assert.match(String(await g.setUpline(s, low, mid)), /too deep.*at most 2 levels deep/);
  assert.match(String(await g.setUpline(s, low, 'not-a-uuid')), /Choose/);
  assert.match(String(await g.setUpline(s, mid, top)), /Nothing changed/);
  await assert.rejects(raw(`UPDATE partners SET parent_id = $2 WHERE user_id = $1`, [low, top]), /set by a staff member/);
  await assert.rejects(raw(`UPDATE partners SET parent_set_by = NULL WHERE user_id = $1`, [mid]), /cannot change/);
  await assert.rejects(raw(`UPDATE partners SET parent_id = NULL WHERE user_id = $1`, [mid]), /set by a staff member/, "the old who is not reused");
  await assert.rejects(raw(`UPDATE partners SET rate_minor_per_lot = 2000, parent_id = NULL, parent_set_by = $2, parent_set_at = NULL WHERE user_id = $1`, [mid, s.id]), /cannot go/, 'an upline change cannot carry a rate change');

  // Level shares: two-person only; checked; levels added in order.
  const sec = ibLevelSections(db!.query).ib_level_splits;
  assert.match(String(await sec.clean({ level: '1', percent: '60' })), /at most 50/);
  assert.match(String(await sec.clean({ level: '3', percent: '5' })), /one at a time/);
  assert.match(String(await sec.clean({ level: '1', percent: '0' })), /Nothing changed/);
  assert.match(String(await sec.clean({ level: '1', percent: '1e2' })), /percent/);
  assert.match(String(await sec.clean({ level: '0', percent: '5' })), /level from 1/);
  await assert.rejects(raw(`UPDATE ib_level_splits SET share_bp = 5000 WHERE level = 1`), /two-person/);
  const c1 = await sec.clean({ level: '1', percent: '10' });
  assert.ok(typeof c1 === 'object' && c1);
  const r1 = await executedRequest(db!.query, 'ib_level_splits', (c1 as { rows: Record<string, unknown>[] }).rows);
  await sec.apply((c1 as { rows: Record<string, unknown>[] }).rows, r1.id); await r1.done();
  const c2 = await sec.clean({ level: '2', percent: '5' });
  const r2 = await executedRequest(db!.query, 'ib_level_splits', (c2 as { rows: Record<string, unknown>[] }).rows);
  await sec.apply((c2 as { rows: Record<string, unknown>[] }).rows, r2.id); await r2.done();
  assert.deepEqual((await g.levelSplits()).map((l) => [l.level, l.shareBp]), [[1, 1000], [2, 500]]);
  await assert.rejects(raw(`DELETE FROM ib_level_splits WHERE level = 2`), /append|not allowed|cannot/i);
  // Now 3 deep is allowed: low under mid under top.
  assert.equal(await g.setUpline(s, low, mid), true);

  // A client of `low` trades: low earns 10 USD/lot, mid 10 % of that, top 5 %.
  const code = String((await one(`INSERT INTO referral_codes (code, user_id, created_at) VALUES ($1, $2, now() - interval '1 day') RETURNING code`, ['LV' + key().slice(0, 6).toUpperCase(), low])).code);
  const client = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2, now() - interval '5 hours') RETURNING id`, [`f${key()}@example.com`, code])).id);
  await g.runEngine();
  assert.equal(String((await one(`SELECT status FROM referrals WHERE referred_id = $1`, [client])).status), 'active');
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  const acct = String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server) VALUES ($1, $2, 'real', 'pro', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen') RETURNING id`, [client, String(30_000_000 + Math.floor(Math.random() * 60_000_000))])).id);
  let t = 1;
  const deal = async (vol: number) => String((await one(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, currency, source)
     VALUES ($1, $2, 'EURUSD', 'buy', $3, 5, 108000, 108100, now() - interval '2 hours', now() - interval '1 hour', 100, 'USD', 'test_server') RETURNING id`, [acct, t++, vol])).id);
  const d1 = await deal(150); // 1.50 lots → low 15.00, mid 1.50, top 0.75
  assert.equal((await g.runEngine()).accrued, 1);
  assert.equal((await g.runEngine()).accrued, 0, 'once per deal');
  const rows = await raw(`SELECT level, partner_id, source_partner_id, amount_minor, client_id, release_at FROM partner_commissions WHERE deal_id = $1 ORDER BY level`, [d1]);
  assert.deepEqual(rows.map((r) => [r.level, r.partner_id, r.source_partner_id, Number(r.amount_minor)]), [[0, low, null, 1500], [1, mid, low, 150], [2, top, low, 75]]);
  assert.ok(rows.every((r) => r.client_id === client && String(r.release_at) === String(rows[0]!.release_at)));
  const midView = await g.partnerCommissions(mid);
  assert.deepEqual(midView.map((c) => [c.level, c.amountMinor]), [[1, 150n]]);
  assert.ok(!JSON.stringify(midView, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).includes(client), 'no client id in the upline view');

  // Forged upline rows are refused at commit.
  const d2 = await deal(100);
  await assert.rejects(raw(`INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, level, source_partner_id) VALUES ($1, $2, $3, 100, 99999, now() + interval '30 days', 1, $4)`, [d2, mid, client, low]), /copies its level-0/);
  assert.equal((await g.runEngine()).accrued, 1);
  await assert.rejects(raw(`UPDATE partner_commissions SET level = 3 WHERE deal_id = $1 AND level = 2`, [d2]), /cannot change/);
  // Wrong amount on a valid-looking upline row (copying the level-0 row by hand) is refused too.
  const d3 = await deal(100);
  await assert.rejects(raw(`WITH b AS (INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at) VALUES ($1, $2, $3, 100, 1000, now() + interval '30 days') RETURNING *)
    INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, level, source_partner_id) SELECT deal_id, $4, client_id, volume_centilots, 500, release_at, 1, partner_id FROM b`, [d3, low, client, mid]), /copies its level-0/);

  // A suspended upline earns nothing new; the others still do.
  assert.ok(await g.decidePartner(s, mid, 'suspend', undefined, 'Paused for review'));
  const d4 = await deal(100);
  await g.runEngine();
  assert.deepEqual((await raw(`SELECT level FROM partner_commissions WHERE deal_id = $1 ORDER BY level`, [d4])).map((r) => r.level), [0, 2]);
  assert.ok(await g.decidePartner(s, mid, 'resume'));

  // After 30 days every level is paid into its own wallet once (rows written 31 days ago, copied correctly).
  const due = await deal(200);
  await raw(`WITH b AS (INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, created_at)
      VALUES ($1, $2, $3, 200, 2000, now() - interval '1 minute', now() - interval '31 days') RETURNING *)
    INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, created_at, level, source_partner_id)
    SELECT deal_id, x.p, client_id, volume_centilots, x.amt, release_at, created_at, x.lvl, partner_id FROM b, (VALUES ($4::uuid, 200::bigint, 1::smallint), ($5::uuid, 100::bigint, 2::smallint)) x(p, amt, lvl)`, [due, low, client, mid, top]);
  const bal = async (u: string) => Number((await raw(`SELECT b.balance FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = $1`, [`wallet:${u}:USD`]))[0]?.balance ?? 0);
  const paid = await g.runEngine();
  assert.equal(paid.partnersPaid, 3);
  assert.deepEqual([await bal(low), await bal(mid), await bal(top)], [2000, 200, 100]);
  assert.equal((await g.runEngine()).partnersPaid, 0, 'paid once');
  assert.deepEqual((await new LedgerRepo(db!.query).reconcile()).problems, []);
});

/**
 * Partner plans (Step 19): per lot with rates per symbol and account type, revenue and spread share, CPA once per
 * qualified client; the database works out every amount and refuses any other.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, executedRequest, type TestDb } from '../../money/test/db.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService } from '../src/growth.ts';
import { partnerPlanSections, parseRates, ratesText } from '../src/plans.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(6).toString('hex');
const verified = new Set<string>();
const audits: { action: string; target: string; details?: Record<string, unknown> }[] = [];
const growth = () => new GrowthService({ repo: new GrowthRepo(db!.query), ledger: new LedgerRepo(db!.query), compliance: { allowance: async (id) => ({ withdraw: verified.has(id) ? 'ok' as const : 'verify' as const }) }, audit: async (_s, action, target, details) => { audits.push({ action, target, details }); } });

test('rate lines are parsed strictly', () => {
  assert.deepEqual(parseRates('XAUUSD * 8\n* pro 6.5\n', 'per_lot'), [{ symbol: 'XAUUSD', type: '*', rate: 800 }, { symbol: '*', type: 'pro', rate: 650 }]);
  assert.match(String(parseRates('XAUUSD * 21', 'per_lot')), /0 to 20 USD/);
  assert.match(String(parseRates('XAUUSD * 51', 'revenue_share')), /0 to 50 %/);
  assert.match(String(parseRates('xauusd * 1', 'per_lot')), /symbol/);
  assert.match(String(parseRates("EURUSD pro' 1", 'per_lot')), /account type/);
  assert.match(String(parseRates('EURUSD * 1\nEURUSD * 2', 'per_lot')), /twice/);
  assert.match(String(parseRates('EURUSD 1', 'per_lot')), /SYMBOL TYPE RATE/);
  assert.match(String(parseRates(Array.from({ length: 201 }, (_, i) => `S${String(i).padStart(3, '0')} * 1`).join('\n'), 'per_lot')), /200/);
  assert.equal(ratesText([{ symbol: 'XAUUSD', type: '*', rate: 800 }]), 'XAUUSD * 8.00');
});

test('partner plans on PostgreSQL', { skip: skip() }, async () => {
  const g = growth();
  const s = { id: String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'C', '{compliance}', 'active') RETURNING id`, [`c${key()}@helogen.test`])).id) };
  const sec = partnerPlanSections(db!.query).partner_plans;
  const save = async (input: Record<string, unknown>) => {
    const c = await sec.clean(input);
    assert.ok(typeof c === 'object' && c, String(c));
    const r = await executedRequest(db!.query, 'partner_plans', c.rows);
    await sec.apply(c.rows, r.id); await r.done();
  };
  // Checks before any request.
  assert.match(String(await sec.clean({ code: 'Bad Code', name: 'x', kind: 'per_lot', rate: '5' })), /code/);
  assert.match(String(await sec.clean({ code: 'gold', name: '<b>', kind: 'per_lot', rate: '5' })), /name/);
  assert.match(String(await sec.clean({ code: 'gold', name: 'Gold', kind: 'cpa_only', rate: '5' })), /how the partner is paid/);
  assert.match(String(await sec.clean({ code: 'gold', name: 'Gold', kind: 'per_lot', rate: '25' })), /0 to 20 USD/);
  assert.match(String(await sec.clean({ code: 'gold', name: 'Gold', kind: 'per_lot', rate: '5', cpa: '5000' })), /CPA/);
  await assert.rejects(raw(`INSERT INTO partner_plans (code, name, kind, base_rate) VALUES ('x1', 'X', 'per_lot', 500)`), /two-person/);

  await save({ code: 'gold', name: 'Gold IB', kind: 'per_lot', rate: '5', rates: 'XAUUSD * 8\n* pro 6', cpa: '25', cpaMinDeposit: '100' });
  await save({ code: 'share', name: 'Revenue share', kind: 'revenue_share', rate: '20' });
  await save({ code: 'spread', name: 'Spread share', kind: 'spread_share', rate: '30' });
  assert.match(String(await sec.clean({ code: 'gold', name: 'Gold IB', kind: 'revenue_share', rate: '5' })), /keeps its kind/);
  assert.match(String(await sec.clean({ code: 'gold', name: 'Gold IB', kind: 'per_lot', rate: '5', rates: 'XAUUSD * 8\n* pro 6', cpa: '25', cpaMinDeposit: '100' })), /Nothing changed/);
  const r0 = await executedRequest(db!.query, 'partner_plans', [{ code: 'gold', name: 'Gold IB', kind: 'revenue_share', base_rate: 500, rates: [], cpa_minor: '2500', cpa_min_deposit_minor: '10000' }]);
  await assert.rejects(raw(`UPDATE partner_plans SET kind = 'revenue_share', base_rate = 500, rates = '[]', request_id = $1 WHERE code = 'gold'`, [r0.id]), /keeps its kind/);
  const plans = await g.plans();
  assert.deepEqual(plans.map((p) => [p.code, p.kind, p.baseRate, p.rates.length, p.cpaMinor]), [['gold', 'per_lot', 500, 2, 2500n], ['share', 'revenue_share', 2000, 0, 0n], ['spread', 'spread_share', 3000, 0, 0n]]);

  // A partner with a client on a 'pro' real account.
  const ib = (await newUser(db!.raw)).id; verified.add(ib);
  assert.ok((await g.applyPartner({ userId: ib, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
  assert.ok(await g.decidePartner(s, ib, 'approve', '10'));
  assert.equal(await g.setPlan(s, ib, 'gold'), true);
  assert.deepEqual(audits.at(-1), { action: 'partner.plan', target: ib, details: { plan: 'gold' } });
  assert.match(String(await g.setPlan(s, ib, 'nope')), /Choose a plan/);
  assert.match(String(await g.setPlan(s, ib, "gold' OR 1=1")), /Choose a plan/);
  assert.match(String(await g.setPlan(s, ib, 'gold')), /Nothing changed/);
  await assert.rejects(raw(`UPDATE partners SET plan_code = 'share' WHERE user_id = $1`, [ib]), /set by a staff member/);
  await assert.rejects(raw(`UPDATE partners SET plan_code = NULL, plan_set_by = $2 WHERE user_id = $1`, [ib, s.id]), /set by a staff member/);
  const code = String((await one(`INSERT INTO referral_codes (code, user_id, created_at) VALUES ($1, $2, now() - interval '1 day') RETURNING code`, ['PL' + key().slice(0, 6).toUpperCase(), ib])).code);
  const client = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2, now() - interval '5 hours') RETURNING id`, [`f${key()}@example.com`, code])).id);
  await g.runEngine();
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  const acct = String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server) VALUES ($1, $2, 'real', 'pro', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen') RETURNING id`, [client, String(30_000_000 + Math.floor(Math.random() * 60_000_000))])).id);
  let t = 1;
  const deal = async (symbol: string, vol: number, commission = 0) => String((await one(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, currency, source)
     VALUES ($1, $2, $3, 'buy', $4, 5, 108000, 108100, now() - interval '2 hours', now() - interval '1 hour', 100, $5, 'USD', 'test_server') RETURNING id`, [acct, t++, symbol, vol, -commission])).id);
  const amount = async (id: string) => Number((await one(`SELECT amount_minor FROM partner_commissions WHERE deal_id = $1 AND level = 0`, [id])).amount_minor);

  // per lot: XAUUSD special 8 USD; EURUSD on 'pro' 6 USD (symbol beats type; type beats base 5).
  const gold = await deal('XAUUSD', 150), eur = await deal('EURUSD', 100);
  assert.equal((await g.runEngine()).accrued, 2);
  assert.deepEqual([await amount(gold), await amount(eur)], [1200, 600]);
  // The database refuses any other amount.
  const forged = await deal('EURUSD', 100);
  await assert.rejects(raw(`INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at) VALUES ($1, $2, $3, 100, 99999, now() + interval '30 days')`, [forged, ib, client]), /match the partner's plan/);
  await g.runEngine(); // the honest row for `forged`
  assert.equal(await amount(forged), 600);

  // Revenue share 20 % of the commission the client paid (7.00 USD) = 1.40; spread share on a server deal = 0.
  assert.equal(await g.setPlan(s, ib, 'share'), true);
  const rev = await deal('EURUSD', 100, 700);
  await g.runEngine();
  assert.equal(await amount(rev), 140);
  assert.equal(await g.setPlan(s, ib, 'spread'), true);
  const spr = await deal('EURUSD', 100, 700);
  await g.runEngine();
  assert.equal(await amount(spr), 0, 'spread unknown on trading-server deals');
  // No plan: the partner's own rate per lot (10 USD).
  assert.equal(await g.setPlan(s, ib, ''), true);
  const own = await deal('EURUSD', 100);
  await g.runEngine();
  assert.equal(await amount(own), 1000);

  // CPA: once, only when the client is verified and deposited the minimum.
  assert.equal(await g.setPlan(s, ib, 'gold'), true);
  const l = new LedgerRepo(db!.query);
  await l.ensureClearing('demo', 'USD');
  const w = await l.ensureWallet(client, 'USD');
  const dep = async (minor: bigint) => {
    const d = await l.createDeposit({ userId: client, accountId: w, amountMinor: minor, currency: 'USD', provider: 'demo', method: 'demo_card', idempotencyKey: key() + key() });
    assert.ok(typeof d === 'object');
    const ref = `ref_${key()}`;
    assert.ok(await l.depositPending(d.id, ref));
    assert.ok(await l.confirmDeposit(d.id, { amountMinor: minor, currency: 'USD', providerRef: ref, route: 'Test card', payerHash: randomBytes(32).toString('hex') }));
  };
  await dep(5_000n);
  assert.equal((await g.runEngine()).cpa, 0, 'below the minimum');
  await dep(5_000n);
  assert.equal((await g.runEngine()).cpa, 0, 'not verified yet');
  await assert.rejects(raw(`INSERT INTO partner_cpa (client_id, partner_id, plan_code, amount_minor, release_at) VALUES ($1, $2, 'gold', 9999, now() + interval '30 days')`, [client, ib]), /qualified client/);
  verified.add(client);
  assert.equal((await g.runEngine()).cpa, 1);
  assert.equal((await g.runEngine()).cpa, 0, 'once per client');
  assert.equal(Number((await one(`SELECT amount_minor FROM partner_cpa WHERE client_id = $1`, [client])).amount_minor), 2500);
  await assert.rejects(raw(`UPDATE partner_cpa SET amount_minor = 5000 WHERE client_id = $1`, [client]), /cannot change/);
  await assert.rejects(raw(`UPDATE partner_cpa SET status = 'paid', paid_at = now() WHERE client_id = $1`, [client]), /30-day hold/);
  const sum = await g.partnerSummary(ib);
  assert.equal(sum.heldMinor, 1200n + 600n + 600n + 140n + 0n + 1000n + 2500n);
  assert.deepEqual((await l.reconcile()).problems, []);
});

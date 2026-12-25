/**
 * Part D: one customer's whole journey through the sandbox adapters, then every Phase 5 report read back.
 * A partner signs up a client; the client deposits by bank (signed webhook), trades a real lot on the web terminal
 * (spread and commission booked), trades on the MT5 side (partner commission accrued and held), withdraws to a bank
 * through the sandbox payout provider (sent once, read back, completed). The ledger still reconciles, and the KPIs,
 * income, money, IB and regulator reports agree with what happened.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher } from '@helogen/identity';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../../money/src/index.ts';
import { PayoutService, SandboxPayoutProvider } from '../../money/src/payout.ts';
import { TradingRepo } from '../../trading/src/repo.ts';
import { TradingService, type TradeAccount, type LiveQuote, type SymbolInfo, type PriceCheck } from '../../trading/src/service.ts';
import { GrowthRepo } from '../../support/src/growth-repo.ts';
import { GrowthService } from '../../support/src/growth.ts';
import { ibReport, cleanIbFilter } from '../../support/src/ib-report.ts';
import { testDb, newUser, type TestDb } from '../../money/test/db.ts';
import { cleanRange } from '../src/range.ts';
import { kpis } from '../src/kpis.ts';
import { incomeRisk } from '../src/income-risk.ts';
import { moneyReport, cleanMoneyFilter } from '../src/money-report.ts';
import { buildTable, cleanRegulatory, generateRegulatory } from '../src/regulatory.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const SECRET = randomBytes(32).toString('hex');
const open = { call: <T>(f: () => Promise<T>) => f() };

const quotes = new Map<string, LiveQuote>();
const setQ = (bid: number, ask: number) => quotes.set('EURUSD', { bidPoints: bid, askPoints: ask, stale: false, ts: Date.now() });
const SYMBOLS: SymbolInfo[] = [{ symbol: 'EURUSD', name: 'Euro / US Dollar', category: 'forex', digits: 5, trade: 'open' }];
const prices = {
  async tradeCheck(): Promise<PriceCheck> { const q = quotes.get('EURUSD')!; return { ok: true, bidPoints: q.bidPoints, askPoints: q.askPoints, digits: 5, ts: q.ts }; },
  async symbols() { return SYMBOLS; },
  async quotes() { return new Map(quotes); },
};

test('Part D: a customer journey end to end, and every report agrees', { skip: skip() }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const ledger = new LedgerRepo(db!.query);
  const staff = String((await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Compliance One', '{compliance,finance}', 'active') RETURNING id`, [`c${key().slice(0, 8)}@helogen.test`])).id);

  // 1. A partner (10 USD a lot) brings a client who signs up with the invite code.
  const g = new GrowthService({ repo: new GrowthRepo(db!.query), ledger, compliance: { allowance: async () => ({ withdraw: 'ok' as const }) } });
  const ib = await newUser(db!.raw);
  assert.ok((await g.applyPartner({ userId: ib.id, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
  assert.ok(await g.decidePartner({ id: staff }, ib.id, 'approve', '10'));
  const code = String((await one(`INSERT INTO referral_codes (code, user_id, created_at) VALUES ($1, $2, now() - interval '1 day') RETURNING code`, ['E2' + key().slice(0, 6).toUpperCase(), ib.id])).code);
  const clientId = String((await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code, created_at)
    VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2, now() - interval '5 hours') RETURNING id`, [`e${key().slice(0, 8)}@example.com`, code])).id);
  await g.runEngine();
  assert.equal(String((await one(`SELECT referrer_id FROM referrals WHERE referred_id = $1 AND kind = 'partner' AND status = 'active'`, [clientId])).referrer_id), ib.id);
  const user = { id: clientId, emailVerifiedAt: new Date(), status: 'active' } as MoneyActor['user'];

  // 2. Money in: 15,000.00 to the real trading account and 3,000.00 to the wallet, by bank, confirmed by signed webhooks.
  const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
  const psp = new DemoPsp(SECRET);
  const bank = new SandboxPayoutProvider('bank', { secret: SECRET, settleMs: 0 });
  const payouts = new PayoutService({ query: db!.query, ledger, providers: [bank], production: false, breaker: open, checkAfterMs: 0,
    unseal: (s, u) => { try { return cipher.decrypt(s, `wd-dest:${u}`); } catch { return null; } } });
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 1_000_000n },
    payouts: { channels: () => payouts.channels(), seal: (d, u) => cipher.encrypt(d, `wd-dest:${u}`) } });
  const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
  const tid = String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'raw', 'mt5', 'USD', 100, 'scrypt$x', 'Helogen-Test') RETURNING id`, [clientId, String(20_000_000 + Math.floor(Math.random() * 70_000_000))])).id);
  const accs = await money.accounts(actor, [{ id: tid, number: '1', currency: 'USD', status: 'active', nickname: '', typeName: 'Raw' }]);
  const pay = async (accountId: string, amount: string) => {
    const d = await money.startDeposit(actor, { accountId, amount, method: 'demo_bank', idempotencyKey: key() });
    assert.ok(d.ok, show(d)); if (!d.ok) throw new Error('deposit');
    const h = psp.finishPayment(d.deposit.providerRef!, true, Date.now(), '9988776655')!;
    assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
    assert.notEqual(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'rejected', 'a repeat is accepted and changes nothing (totals checked below)');
  };
  await pay(accs.find((x) => x.tradingAccountId === tid)!.id, '15000');
  await pay(accs.find((x) => x.kind === 'wallet')!.id, '3000');

  // 3. A real lot on the web terminal: spread and commission booked at the close.
  const acct: TradeAccount = { id: tid, userId: clientId, number: '1', kind: 'real', currency: 'USD', leverage: 100, status: 'active', stopOutPercent: 0, marginCallPercent: 30, cent: false, commissionPerLotMinor: 350 };
  const svc = new TradingService({ repo: new TradingRepo(db!.query), prices, ledger, realAllowed: async () => 'ok' });
  setQ(108_500, 108_510);
  const o = await svc.open(clientId, acct, { symbol: 'EURUSD', side: 'buy', volume: '1', idempotencyKey: key() });
  assert.ok(o.ok, show(o)); if (!o.ok) return;
  setQ(108_600, 108_620);
  const c = await svc.close(clientId, acct, { positionId: o.position.id, idempotencyKey: key() });
  assert.ok(c.ok, show(c)); if (!c.ok) return;
  const booked = await raw(`SELECT kind, amount_minor::text AS a FROM broker_income WHERE position_id = $1 ORDER BY kind`, [o.position.id]);
  assert.deepEqual(booked.map((r) => r.kind), ['commission', 'spread']);

  // 4. Two lots on the MT5 side an hour ago: the partner's 20.00 commission is written and held.
  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
  await raw(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, currency, source)
    VALUES ($1, 900001, 'EURUSD', 'buy', 200, 5, 108000, 108100, now() - interval '1 hour', now() - interval '30 minutes', 2000, 'USD', 'test_server')`, [tid]);
  await g.runEngine();
  const held = await one(`SELECT amount_minor::text AS a, status FROM partner_commissions WHERE partner_id = $1 AND level = 0`, [ib.id]);
  assert.deepEqual([held.a, held.status], ['2000', 'held']);

  // 5. Money out: 100.00 from the wallet to a bank account; sent once by the sandbox provider, read back, completed.
  const routes = await money.withdrawalRoutes(actor);
  const route = routes.find((r) => r.payoutChannel === 'bank')!.route;
  const wd = await money.requestWithdrawal(actor, { accountId: accs.find((x) => x.kind === 'wallet')!.id, amount: '100', route, idempotencyKey: key(), destination: 'City Bank, Gulshan, 1234567890' });
  assert.ok(wd.ok, show(wd)); if (!wd.ok) return;
  assert.equal((await payouts.run()).sent, 1);
  assert.equal((await payouts.run()).sent, 0, 'never twice');
  assert.equal((await payouts.check()).completed, 1);
  assert.equal(String((await one(`SELECT status FROM withdrawals WHERE id = $1`, [wd.withdrawal.id])).status), 'completed');

  // 6. Everything still reconciles.
  assert.deepEqual((await ledger.reconcile()).problems, []);

  // 7. Every report agrees with the journey.
  const r = cleanRange({ from: today, to: today });
  const k = await kpis(db!.query, r);
  assert.ok(k.current.signups >= 1 && k.current.firstDepositors >= 1 && k.current.activeTraders >= 1, show(k.current));
  assert.ok(k.current.realTrades >= 2 && k.current.realCentilots >= 300);
  assert.ok(k.current.brokerIncomeUsdMinor > 0n);
  assert.equal(k.current.partnerCostUsdMinor, 2000n);
  const kusd = k.money.find((m) => m.currency === 'USD')!;
  assert.deepEqual([kusd.depositMinor, kusd.withdrawalMinor], [1_800_000n, 10_000n]);

  const ir = await incomeRisk(db!.query, r);
  const iusd = ir.lines.find((l) => l.currency === 'USD')!;
  assert.equal(iusd.trades, 1, 'web terminal trades are the positions');
  assert.equal(iusd.commissionMinor, 700n);
  assert.equal(iusd.partnerCostMinor, 2000n);
  assert.equal(iusd.customerResultMinor, c.position.profitMinor);
  assert.equal(iusd.netMinor, iusd.houseResultMinor + iusd.withdrawalFeesMinor - 2000n);

  const dep = await moneyReport(db!.query, cleanMoneyFilter({ from: today, to: today }));
  assert.equal(dep.byStatus.find((s) => s.status === 'confirmed')!.count, 2);
  const out = await moneyReport(db!.query, cleanMoneyFilter({ kind: 'withdrawals', from: today, to: today, status: 'completed' }));
  assert.deepEqual(out.rows.map((x) => [x.id, x.amountMinor]), [[wd.withdrawal.id, 10_000n]]);

  const ibr = await ibReport(db!.query, cleanIbFilter({ from: today, to: today }));
  const mine = ibr.rows.find((x) => x.partnerId === ib.id)!;
  assert.deepEqual([mine.clients, mine.newClients, mine.traders, mine.ownMinor, mine.heldMinor], [1, 1, 1, 2000n, 2000n], show(mine));

  const reg = (kind: string) => cleanRegulatory({ kind, from: today, to: today })!;
  const rec = () => ledger.reconcile();
  const funds = await buildTable(db!.query, reg('client_funds'), rec);
  const owed = funds.rows.find((x) => x[1] === 'USD')!;
  const totals = (await ledger.reconcile()).totals;
  assert.equal(owed[5], (Number(totals.USD) / 100).toFixed(2), 'client funds report equals the live ledger');
  const large = await buildTable(db!.query, reg('large_transactions'), rec);
  assert.ok(large.rows.some((x) => x[2] === clientId && x[6] === '15000.00'));
  assert.ok(!large.rows.some((x) => x[6] === '3000.00'));
  const stored = await generateRegulatory(db!.query, reg('reconciliation'), staff, rec);
  assert.equal(stored.problems, 0);
});

/**
 * Social (copy) trading on a real PostgreSQL database: the copy engine, high-water-mark fees, stop-loss,
 * abuse cases and database rules. Tests named "GATE:" are counted by the Phase 8 gate.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, pool, type TestDb } from '../../money/test/db.ts';
import { SocialRepo } from '../src/repo.ts';
import { SocialService, type Actor } from '../src/service.ts';
import { copyVolume, copyResult, fee, isoWeek, weekStart, strategyStats, hasTrackRecord } from '../src/maths.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const ledger = () => new LedgerRepo(db!.query);
const switches = new Set<string>();
const service = (now: () => number = Date.now) => new SocialService({ repo: new SocialRepo(db!.query), ledger: ledger(), paused: (k) => switches.has(k), now });
const key = () => randomBytes(12).toString('hex');
const D = 86_400_000;

/* ---------------- helpers ---------------- */
async function user(): Promise<Actor> { return { userId: (await newUser(db!.raw)).id, emailVerified: true }; }
async function realAccount(userId: string, currency = 'USD'): Promise<string> {
  const r = await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
    VALUES ($1, $2, 'real', 'pro', 'mt5', $3, 500, 'scrypt$1$x', 'Helogen-Real') RETURNING id`, [userId, String(10_000_000 + randomInt(89_999_999)), currency]);
  return String(r[0]!.id);
}
/** Real money in, the way a confirmed deposit does it (test provider). */
async function fund(ledgerAccountId: string, userId: string, amount: bigint, currency = 'USD') {
  const l = ledger();
  await l.ensureClearing('demo', currency);
  const d = await l.createDeposit({ userId, accountId: ledgerAccountId, amountMinor: amount, currency, provider: 'demo', method: 'demo_bank', idempotencyKey: key() });
  assert.ok(typeof d === 'object');
  const ref = `ref_${key()}`;
  assert.ok(await l.depositPending(d.id, ref));
  assert.ok(await l.confirmDeposit(d.id, { amountMinor: amount, currency, providerRef: ref, route: 'test' }));
}
async function wallet(userId: string, amount: bigint, currency = 'USD') { const id = await ledger().ensureWallet(userId, currency); if (amount > 0n) await fund(id, userId, amount, currency); return id; }
async function balance(ledgerAccountId: string): Promise<bigint> { return BigInt(String((await db!.raw(`SELECT balance FROM ledger_balances WHERE account_id = $1`, [ledgerAccountId]))[0]!.balance)); }

/** A provider: verified user, funded real account (strategy equity), a strategy. */
async function provider(equity: bigint, commissionPct = '20', name = `Strat ${key().slice(0, 6)}`) {
  const p = await user();
  const acct = await realAccount(p.userId);
  await fund(await ledger().ensureTrading(p.userId, acct, 'USD'), p.userId, equity);
  const r = await service().createStrategy(p, { tradingAccountId: acct, name, description: 'Test <b>strategy</b>', commissionPct, minInvestment: '50' });
  assert.ok(r.ok, JSON.stringify(r));
  return { actor: p, account: acct, strategyId: r.ok ? r.id : '' };
}
async function flagOn() { await db!.raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on' RETURNING key`, []); }
let ticket = 1;
interface Deal { id: string; vol: bigint; net: bigint; openedAt: Date; closedAt: Date }
async function deals(account: string, rows: { vol: number; profit: bigint; commission?: bigint; swap?: bigint; openedAt: Date; closedAt: Date }[]): Promise<Deal[]> {
  const out: Deal[] = [];
  for (let i = 0; i < rows.length; i += 150) {
    const chunk = rows.slice(i, i + 150);
    const params: unknown[] = [];
    const vals = chunk.map((d) => {
      const v = [account, ticket++, d.vol, d.openedAt, d.closedAt, String(d.profit), String(d.commission ?? 0n), String(d.swap ?? 0n)];
      const base = params.length; params.push(...v);
      return `($${base + 1}, $${base + 2}, 'EURUSD', 'buy', $${base + 3}, 5, 108000, 108100, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, 0, 'USD', 'test_server')`;
    });
    const r = await db!.raw(`INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, commission_minor, swap_minor, swap_saved_minor, currency, source)
      VALUES ${vals.join(',')} RETURNING id, volume_centilots, (profit_minor + commission_minor + swap_minor) AS net, opened_at, closed_at`, params);
    for (const x of r) out.push({ id: String(x.id), vol: BigInt(String(x.volume_centilots)), net: BigInt(String(x.net)), openedAt: new Date(String(x.opened_at)), closedAt: new Date(String(x.closed_at)) });
  }
  return out;
}
async function startedAt(investmentId: string) { return new Date(String((await db!.raw(`SELECT started_at FROM investments WHERE id = $1`, [investmentId]))[0]!.started_at)); }

/**
 * The oracle: what the engine MUST produce, worked out independently in plain bigint code.
 * Week by week: copy the deals closed in that week (closing order), charge the fee, then copy the rest.
 */
function oracle(o: { invested: bigint; stopLoss: bigint | null; bp: bigint; strategyEquity: bigint; started: Date; deals: Deal[]; now: Date }) {
  let eq = o.invested, hwm = o.invested, fees = 0n, stopped: string | null = null, copied = 0;
  const weekly: { key: string; fee: bigint }[] = [];
  const list = o.deals.filter((d) => d.openedAt >= o.started).sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime() || Number(BigInt(a.id) - BigInt(b.id)));
  let i = 0;
  const copyUntil = (until: Date | null) => {
    for (; i < list.length && !stopped; i++) {
      const d = list[i]!;
      if (until && d.closedAt >= until) return;
      const v = copyVolume(d.vol, eq, o.strategyEquity);
      eq += copyResult(d.net, d.vol, v, eq); copied++;
      if (eq === 0n) stopped = 'empty'; else if (o.stopLoss !== null && eq <= o.stopLoss) stopped = 'stop_loss';
    }
  };
  for (let b = new Date(weekStart(o.started).getTime() + 7 * D); b <= weekStart(o.now) && !stopped; b = new Date(b.getTime() + 7 * D)) {
    copyUntil(b);
    if (stopped) break;
    const f = fee(eq, hwm, o.bp); eq -= f.fee; fees += f.fee; hwm = f.hwmAfter; weekly.push({ key: isoWeek(new Date(b.getTime() - D)), fee: f.fee });
  }
  if (!stopped) copyUntil(null);
  if (stopped) { const f = fee(eq, hwm, o.bp); fees += f.fee; eq -= f.fee; }
  return { equity: stopped ? 0n : eq, returned: stopped ? eq : 0n, fees, hwm, stopped, copied, weekly };
}

/* ---------------- maths ---------------- */
test('maths: volume floors, results cut toward zero, loss capped, fee only above HWM, ISO weeks', () => {
  assert.equal(copyVolume(150n, 1_000n, 3_000n), 50n);
  assert.equal(copyVolume(1n, 999n, 1_000n), 0n);
  assert.equal(copyVolume(100_000n, 10n ** 12n, 1n), 100_000n);
  assert.equal(copyVolume(10n, 5n, 0n), 0n);
  assert.equal(copyResult(-1_001n, 3n, 1n, 10_000n), -333n); // toward zero, not −334
  assert.equal(copyResult(1_001n, 3n, 1n, 10_000n), 333n);
  assert.equal(copyResult(-50_000n, 1n, 1n, 1_234n), -1_234n); // never below zero equity
  assert.deepEqual(fee(12_345n, 10_000n, 2_000n), { fee: 469n, hwmAfter: 11_876n });
  assert.deepEqual(fee(9_000n, 10_000n, 2_000n), { fee: 0n, hwmAfter: 10_000n });
  assert.deepEqual(fee(10_001n, 10_000n, 2_000n), { fee: 0n, hwmAfter: 10_001n }); // floor(0.2) = 0, HWM still moves up
  for (const [d, k] of [['2026-12-07', '2026-W50'], ['2026-01-01', '2026-W01'], ['2025-12-29', '2026-W01'], ['2027-01-03', '2026-W53'], ['2024-12-30', '2025-W01'], ['2021-01-03', '2020-W53']] as const) assert.equal(isoWeek(new Date(`${d}T12:00:00Z`)), k, d);
  assert.equal(weekStart(new Date('2026-12-10T15:00:00Z')).toISOString(), '2026-12-07T00:00:00.000Z');
  const s = strategyStats([{ netMinor: 1_000n, closedAt: new Date(0) }, { netMinor: -3_000n, closedAt: new Date(1) }, { netMinor: 500n, closedAt: new Date(2) }], 8_500n);
  assert.equal(s.returnBp, -1_500); // start 10,000 → 8,500
  assert.equal(s.maxDrawdownBp, 2_727); // peak 11,000 → 8,000
  assert.equal(s.riskScore, 6);
  assert.equal(hasTrackRecord({ deals: 25, firstDealAt: new Date(Date.now() - 20 * D) }, Date.now()), true);
  assert.equal(hasTrackRecord({ deals: 25, firstDealAt: new Date(Date.now() - 3 * D) }, Date.now()), false);
});

/* ---------------- the load gate ---------------- */
test('GATE: maths exact under load — 8 engines at once give exactly the single-engine result, to the cent; money is conserved', { skip: skip() }, async () => {
  await flagOn();
  const strategies = await Promise.all([provider(500_000_00n, '20'), provider(80_000_00n, '35'), provider(1_234_567n, '0')]);
  const investors = await Promise.all(Array.from({ length: 10 }, () => user()));
  const invs: { id: string; actor: Actor; s: (typeof strategies)[number]; invested: bigint; stop: bigint | null; bp: bigint; wallet: string }[] = [];
  for (const [k, inv] of investors.entries()) {
    const w = await wallet(inv.userId, 20_000_00n);
    for (const s of k % 3 === 0 ? strategies : [strategies[k % 3]!]) {
      const invested = BigInt(randomInt(100_00, 5_000_00));
      const stop = k % 4 === 1 ? invested - BigInt(randomInt(1_00, 30_00)) : null;
      const r = await service().startCopy(inv, { strategyId: s.strategyId, amount: (Number(invested) / 100).toFixed(2), stopLoss: stop === null ? '' : (Number(stop) / 100).toFixed(2), idempotencyKey: key() });
      assert.ok(r.ok, JSON.stringify(r));
      invs.push({ id: r.ok ? r.id : '', actor: inv, s, invested, stop, bp: BigInt(s === strategies[0] ? 2_000 : s === strategies[1] ? 3_500 : 0), wallet: w });
    }
  }
  // Deals over the next three weeks (in the future, like a trading server reporting them), some opened BEFORE the copies.
  const t0 = Date.now();
  const byStrategy = new Map<string, Deal[]>();
  for (const s of strategies) {
    const rows = Array.from({ length: 70 }, (_, i) => {
      const open = new Date(i < 3 ? t0 - 3_600_000 : t0 + 60_000 + randomInt(0, 21 * D));
      return { vol: randomInt(1, 4_000), profit: BigInt(randomInt(-900_00, 1_000_00)), commission: -BigInt(randomInt(0, 700)), swap: BigInt(randomInt(-300, 300)), openedAt: open, closedAt: new Date(open.getTime() + randomInt(60_000, 2 * D)) };
    });
    byStrategy.set(s.strategyId, await deals(s.account, rows));
  }
  const now = t0 + 23 * D;
  const svc = service(() => now);
  const runs = await Promise.all(Array.from({ length: 8 }, () => svc.runEngine()));
  const again = await svc.runEngine(); // a later run finds nothing more to do
  assert.equal(again.copied + again.stopped + again.settled, 0, JSON.stringify(again));
  const copied = runs.reduce((a, r) => a + r.copied, 0);

  let expectedCopied = 0;
  const returned = new Map<string, bigint>();
  for (const inv of invs) {
    const seq = await ledger().balanceOfTrading(inv.s.account);
    const want = oracle({ invested: inv.invested, stopLoss: inv.stop, bp: inv.bp, strategyEquity: seq, started: await startedAt(inv.id), deals: byStrategy.get(inv.s.strategyId)!, now: new Date(now) });
    expectedCopied += want.copied;
    returned.set(inv.actor.userId, (returned.get(inv.actor.userId) ?? 0n) + want.returned - inv.invested);
    const got = (await service().investment(inv.actor, inv.id))!;
    const feeRows = got.settlements;
    assert.equal(got.investment.equityMinor, want.equity, `equity ${inv.id}`);
    assert.equal(got.investment.feesMinor, want.fees, `fees ${inv.id}`);
    assert.equal(got.investment.status === 'closed', want.stopped !== null, `status ${inv.id}`);
    if (want.stopped) assert.equal(got.investment.closeReason, want.stopped);
    for (const w of want.weekly) assert.equal(feeRows.find((f) => f.periodKey === w.key)?.feeMinor, w.fee, `week ${w.key}`);
  }
  const rows = Number((await db!.raw(`SELECT count(*)::int AS n FROM copy_deals WHERE investment_id = ANY($1::uuid[])`, [invs.map((i) => i.id)]))[0]!.n);
  assert.equal(rows, expectedCopied, 'every deal copied exactly once across 8 engines');
  assert.equal(copied, expectedCopied, 'the engines report the same count');
  // Every investor wallet: 20,000 − what they put in + what came back from stopped copies, to the cent.
  for (const [uid, delta] of returned) assert.equal(await balance(invs.find((i) => i.actor.userId === uid)!.wallet), 20_000_00n + delta, `wallet ${uid}`);
  // Ledger: every entry balances, cached balances equal postings, nobody below zero.
  const rec = await ledger().reconcile();
  assert.deepEqual(rec.problems, []);
  // Conservation: what investors paid in = what sits in copies + what came back + fees to providers ± house result.
  const sum = async (sql: string) => BigInt(String((await db!.raw(sql, []))[0]!.s ?? 0));
  const all = await sum(`SELECT sum(b.balance) AS s FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id WHERE a.currency = 'USD'`);
  assert.equal(all, 0n, 'all USD ledger accounts net to zero');
  const providerFees = await sum(`SELECT sum(fee_minor) AS s FROM commission_settlements`);
  const wallets = await sum(`SELECT sum(b.balance) AS s FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id JOIN strategies s ON a.code = 'wallet:' || s.user_id || ':USD'`);
  assert.equal(wallets, providerFees, 'providers received exactly the fees settled');
});

/* ---------------- high-water mark ---------------- */
test('GATE: high-water mark — fee only on new profit; losses and recovery below the mark are free; never charged twice', { skip: skip() }, async () => {
  await flagOn();
  const p = await provider(10_000_00n, '20');
  const inv = await user();
  await wallet(inv.userId, 5_000_00n);
  const r = await service().startCopy(inv, { strategyId: p.strategyId, amount: '1000', stopLoss: '', idempotencyKey: key() });
  assert.ok(r.ok);
  const id = r.ok ? r.id : '';
  const ws = weekStart(new Date()).getTime() + 7 * D; // next week, so every deal opens after the copy started
  const at = (week: number, h: number) => new Date(ws + week * 7 * D + 2 * D + h * 3_600_000);
  // Strategy equity 10,000; the copy ratio follows the investor's equity each time:
  await deals(p.account, [
    { vol: 100, profit: 2_000_00n, openedAt: at(0, 1), closedAt: at(0, 2) },   // vol 10 → +200 → 1,200 → fee 40 → HWM 1,160
    { vol: 100, profit: -3_000_00n, openedAt: at(1, 1), closedAt: at(1, 2) },  // vol 11 → −330 → 830, no fee
    { vol: 100, profit: 2_500_00n, openedAt: at(2, 1), closedAt: at(2, 2) },   // vol 8 → +200 → 1,030 (< 1,160), no fee
    { vol: 100, profit: 1_500_00n, openedAt: at(3, 1), closedAt: at(3, 2) },   // vol 10 → +150 → 1,180 → fee 4 on 20 above → HWM 1,176
  ]);
  const svc = service(() => ws + 4 * 7 * D + D);
  await svc.runEngine(); await svc.runEngine();
  const got = (await svc.investment(inv, id))!;
  const weeks = [...got.settlements].reverse().map((s) => [s.feeMinor, s.hwmBefore, s.hwmAfter]);
  assert.deepEqual(weeks, [[0n, 1_000_00n, 1_000_00n], [40_00n, 1_000_00n, 1_160_00n], [0n, 1_160_00n, 1_160_00n], [0n, 1_160_00n, 1_160_00n], [4_00n, 1_160_00n, 1_176_00n]]);
  assert.equal(got.investment.equityMinor, 1_176_00n);
  assert.equal(got.investment.feesMinor, 44_00n);
  // The provider raises the fee to 50 %: this investment keeps 20 % (fixed when it started).
  await db!.raw(`UPDATE strategies SET commission_bp = 5000 WHERE id = $1 RETURNING id`, [p.strategyId]);
  await deals(p.account, [{ vol: 100, profit: 1_000_00n, openedAt: at(4, 1), closedAt: at(4, 2) }]); // vol 11 → +110 → 1,286
  await service(() => ws + 4 * 7 * D + 3 * D).runEngine();
  const s2 = await service().stopCopy(inv, id);
  assert.ok(s2.ok);
  if (s2.ok) { assert.equal(s2.feeMinor, 22_00n); assert.equal(s2.returnedMinor, 1_264_00n); } // 20 % of 110 above 1,176
  // Stopping twice, settling a closed copy, settling a week twice: nothing.
  assert.equal((await service().stopCopy(inv, id)).ok, false);
  assert.equal(await ledger().settleCopy(id, isoWeek(new Date())), 'not_found');
});

/* ---------------- stop-loss ---------------- */
test('GATE: investor stop-loss — copying stops at the level, the rest goes back, later deals are not copied', { skip: skip() }, async () => {
  await flagOn();
  const p = await provider(1_000_00n, '10'); // copy ratio 1:1 for 1,000
  const inv = await user();
  const w = await wallet(inv.userId, 2_000_00n);
  const r = await service().startCopy(inv, { strategyId: p.strategyId, amount: '1000', stopLoss: '700', idempotencyKey: key() });
  assert.ok(r.ok);
  const t = Date.now();
  await deals(p.account, [
    { vol: 10, profit: -200_00n, openedAt: new Date(t + 60_000), closedAt: new Date(t + 120_000) },   // 800
    { vol: 10, profit: -150_00n, openedAt: new Date(t + 180_000), closedAt: new Date(t + 240_000) },  // ratio now 0.8: vol 8 → −120 → 680 ≤ 700 → stop
    { vol: 10, profit: 5_000_00n, openedAt: new Date(t + 300_000), closedAt: new Date(t + 360_000) }, // never copied
  ]);
  const res = await service(() => t + D).runEngine();
  assert.equal(res.stopped, 1);
  const got = (await service().investment(inv, r.ok ? r.id : ''))!;
  assert.equal(got.investment.status, 'closed');
  assert.equal(got.investment.closeReason, 'stop_loss');
  assert.equal(got.deals.length, 2);
  assert.equal(await balance(w), 1_000_00n + 680_00n); // 1,000 never invested + 680 back
});

/* ---------------- abuse ---------------- */
test('GATE: abuse refused — own strategy, someone else\'s copy, below minimum, double start, no money, paused, closed strategy', { skip: skip() }, async () => {
  await flagOn();
  const p = await provider(10_000_00n, '20');
  // The provider cannot copy their own strategy: the app says "own", and the database refuses a direct insert.
  await wallet(p.actor.userId, 1_000_00n);
  assert.deepEqual(await service().startCopy(p.actor, { strategyId: p.strategyId, amount: '100', idempotencyKey: key() }), { ok: false, error: 'own' });
  const la = await ledger().ensureWallet(p.actor.userId, 'EUR');
  await assert.rejects(db!.raw(`INSERT INTO investments (user_id, strategy_id, ledger_account_id, currency, commission_bp, invested_minor, hwm_minor, idempotency_key) VALUES ($1, $2, $3, 'USD', 2000, 100, 100, 'selfcopy00') RETURNING id`, [p.actor.userId, p.strategyId, la]), /own strategy|investment/);
  const a = await user(); const b = await user();
  await wallet(a.userId, 500_00n);
  assert.deepEqual(await service().startCopy(a, { strategyId: p.strategyId, amount: '10', idempotencyKey: key() }), { ok: false, error: 'below_min' });
  assert.deepEqual(await service().startCopy(a, { strategyId: p.strategyId, amount: '900', idempotencyKey: key() }), { ok: false, error: 'insufficient' });
  assert.deepEqual(await service().startCopy(a, { strategyId: p.strategyId, amount: '100', stopLoss: '150', idempotencyKey: key() }), { ok: false, error: 'stop_loss' });
  const k = key();
  const first = await service().startCopy(a, { strategyId: p.strategyId, amount: '100', idempotencyKey: k });
  assert.ok(first.ok);
  assert.deepEqual(await service().startCopy(a, { strategyId: p.strategyId, amount: '100', idempotencyKey: k }), first); // same click twice = one copy
  assert.deepEqual(await service().startCopy(a, { strategyId: p.strategyId, amount: '100', idempotencyKey: key() }), { ok: false, error: 'exists' });
  // Ten identical clicks at once → one investment, money taken once.
  const c = await user(); const cw = await wallet(c.userId, 500_00n); const ck = key();
  const many = await pool(Array.from({ length: 10 }, () => () => service().startCopy(c, { strategyId: p.strategyId, amount: '200', idempotencyKey: ck })), 10);
  assert.equal(new Set(many.filter((x) => x.ok).map((x) => (x.ok ? x.id : ''))).size, 1);
  assert.equal(await balance(cw), 300_00n);
  // Someone else's copy cannot be stopped or read.
  assert.deepEqual(await service().stopCopy(b, first.ok ? first.id : ''), { ok: false, error: 'not_found' });
  assert.equal(await service().investment(b, first.ok ? first.id : ''), null);
  // Emergency switch: no new copies, engine idle.
  switches.add('pause_copy_trading');
  try {
    assert.deepEqual(await service().startCopy(b, { strategyId: p.strategyId, amount: '100', idempotencyKey: key() }), { ok: false, error: 'paused' });
    assert.equal((await service().runEngine()).paused, true);
  } finally { switches.delete('pause_copy_trading'); }
  // Unverified email; bad input.
  assert.deepEqual(await service().startCopy({ ...b, emailVerified: false }, { strategyId: p.strategyId, amount: '100', idempotencyKey: key() }), { ok: false, error: 'verify' });
  for (const amt of ['-5', '1e5', 'abc', '100.001']) assert.deepEqual(await service().startCopy(b, { strategyId: p.strategyId, amount: amt, idempotencyKey: key() }), { ok: false, error: 'invalid' }, amt);
  // The provider closes the strategy: every investor gets their money back on the next engine run.
  assert.ok((await service().closeStrategy(p.actor, p.strategyId)).ok);
  const after1 = (await service().investment(a, first.ok ? first.id : ''))!;
  assert.equal(after1.investment.closeReason, 'strategy_closed');
  assert.equal(after1.investment.equityMinor, 0n);
  assert.deepEqual(await service().startCopy(b, { strategyId: p.strategyId, amount: '100', idempotencyKey: key() }), { ok: false, error: 'not_found' });
});

test('providers: real own account only, fully verified, clean name, one strategy per account; demo/foreign accounts refused', { skip: skip() }, async () => {
  const p = await user();
  const acct = await realAccount(p.userId);
  const other = await user();
  const foreign = await realAccount(other.userId);
  const demo = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, demo_balance_minor, server) VALUES ($1, $2, 'demo', 'pro', 'mt5', 'USD', 500, 'scrypt$1$x', 1000000, 'Helogen-Demo') RETURNING id`, [p.userId, String(50_000_000 + randomInt(9_999_999))]))[0]!.id);
  const base = { name: 'Calm Trend', description: '', commissionPct: '20', minInvestment: '100' };
  assert.deepEqual(await service().createStrategy(p, { ...base, tradingAccountId: foreign }), { ok: false, error: 'not_found' });
  assert.deepEqual(await service().createStrategy(p, { ...base, tradingAccountId: demo }), { ok: false, error: 'not_found' });
  for (const bad of [{ name: '<script>x</script>' }, { name: 'ab' }, { commissionPct: '60' }, { commissionPct: '-1' }, { commissionPct: '12.5' }, { minInvestment: '1' }]) {
    assert.deepEqual(await service().createStrategy(p, { ...base, ...bad, tradingAccountId: acct }), { ok: false, error: 'invalid' }, JSON.stringify(bad));
  }
  const verifyFull = new SocialService({ repo: new SocialRepo(db!.query), ledger: ledger(), paused: () => false, compliance: { allowance: async () => ({ transfer: 'ok', withdraw: 'verify' }) } });
  assert.deepEqual(await verifyFull.createStrategy(p, { ...base, tradingAccountId: acct }), { ok: false, error: 'verify_full' });
  const ok = await service().createStrategy(p, { ...base, description: 'Low risk <img src=x onerror=alert(1)>trend following', tradingAccountId: acct });
  assert.ok(ok.ok);
  const s = (await service().strategy(ok.ok ? ok.id : ''))!;
  assert.equal(s.description, 'Low risk trend following');
  assert.deepEqual(await service().createStrategy(p, { ...base, name: 'Other', tradingAccountId: acct }), { ok: false, error: 'not_found' }); // account already used
  const p2 = await user(); const a2 = await realAccount(p2.userId);
  assert.deepEqual(await service().createStrategy(p2, { ...base, name: 'calm trend', tradingAccountId: a2 }), { ok: false, error: 'name_taken' });
  // Brand-new strategy: reachable by link, not in the ranked list (track-record rule).
  assert.ok(!(await service().listStrategies()).some((x) => x.id === s.id));
});

/** The database's clock (Docker's clock can drift a few seconds from the PC's). */
const dbNow = async () => new Date(String((await db!.raw(`SELECT clock_timestamp() AS t`, []))[0]!.t)).getTime();

test('database rules: deals before the copy are not copied; terms, history and HWM cannot be changed; test trades need the flag', { skip: skip() }, async () => {
  await db!.raw(`DELETE FROM system_flags WHERE key = 'test_trades' RETURNING key`, []);
  const p = await user(); const acct = await realAccount(p.userId);
  await assert.rejects(deals(acct, [{ vol: 1, profit: 1n, openedAt: new Date(), closedAt: new Date() }]), /development flag/);
  await flagOn();
  const pr = await provider(1_000_00n, '10');
  const inv = await user(); await wallet(inv.userId, 1_000_00n);
  const before = new Date(Date.now() - 60_000);
  const r = await service().startCopy(inv, { strategyId: pr.strategyId, amount: '500', idempotencyKey: key() });
  assert.ok(r.ok);
  const id = r.ok ? r.id : '';
  await deals(pr.account, [{ vol: 10, profit: 100_00n, openedAt: before, closedAt: new Date(Date.now() + 60_000) }, { vol: 10, profit: 100_00n, openedAt: new Date((await dbNow()) + 1_000), closedAt: new Date(Date.now() + 120_000) }]);
  await service().runEngine();
  assert.equal((await service().investment(inv, id))!.deals.length, 1); // the deal opened before the copy started was skipped
  for (const [sql, err] of [
    [`UPDATE investments SET commission_bp = 0 WHERE id = $1 RETURNING id`, /terms cannot change/],
    [`UPDATE investments SET invested_minor = 1 WHERE id = $1 RETURNING id`, /terms cannot change/],
    [`UPDATE investments SET hwm_minor = 1 WHERE id = $1 RETURNING id`, /never goes down/],
    [`DELETE FROM investments WHERE id = $1 RETURNING id`, /append-only|cannot/],
    [`UPDATE copy_deals SET pnl_minor = 999999 WHERE investment_id = $1 RETURNING id`, /append-only|cannot/],
    [`DELETE FROM copy_deals WHERE investment_id = $1 RETURNING id`, /append-only|cannot/],
  ] as const) await assert.rejects(db!.raw(sql, [id]), err, sql);
  assert.equal((await db!.raw(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('copy_deals_no_truncate', 'commission_settlements_no_truncate')`, []))[0]!.n, 2);
});

test('history: copy money shows on the wallet history (out at start, back at stop, fee in for the provider)', { skip: skip() }, async () => {
  await flagOn();
  const p = await provider(1_000_00n, '50');
  const inv = await user(); await wallet(inv.userId, 500_00n);
  const r = await service().startCopy(inv, { strategyId: p.strategyId, amount: '200', idempotencyKey: key() });
  assert.ok(r.ok);
  const t0 = Math.max(Date.now(), await dbNow()); // the database clock (copy start time) may run ahead of this PC's (Docker)
  await deals(p.account, [{ vol: 10, profit: 100_00n, openedAt: new Date(t0 + 1_000), closedAt: new Date(t0 + 60_000) }]); // ratio 0.2 → vol 2 → +20
  await service(() => t0 + D).runEngine();
  const stop = await service().stopCopy(inv, r.ok ? r.id : '');
  // When the engine's clock (t0 + 1 day) crosses Monday 00:00 UTC, the weekly settlement takes the fee before the stop
  // does (the test failed every Sunday). Either way the provider is paid 10.00 once and the investor gets 210.00 back.
  // The stop writes its own 'close' settlement row (that is stop.feeMinor): count only the weekly ones here, or the
  // same fee is counted twice and the test fails on every day but Sunday.
  const settled = ((await service().investment(inv, r.ok ? r.id : ''))?.settlements ?? []).filter((x) => x.periodKey !== 'close').reduce((n, x) => n + x.feeMinor, 0n);
  assert.ok(stop.ok && stop.feeMinor + settled === 10_00n && stop.returnedMinor === 210_00n);
  const mine = (await ledger().history(inv.userId, { type: 'copy' })).map((h) => [h.status, h.amountMinor]);
  assert.deepEqual(mine.sort(), [['copy_start', -200_00n], ['copy_stop', 210_00n]].sort());
  const theirs = (await ledger().history(p.actor.userId, { type: 'copy' })).map((h) => [h.status, h.amountMinor]);
  assert.deepEqual(theirs, [['copy_fee', 10_00n]]);
});

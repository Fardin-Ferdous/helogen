/**
 * Phase 4 gate: "10,000 concurrent ops: no double spend, ledger balances."
 * 50 customers, each funded through the real deposit flow. Then STRESS_OPS (default 10,000) mixed
 * operations run with up to 64 at the same time: transfers both ways, withdrawals, cancels, and
 * repeats of earlier requests (same idempotency key). Afterwards:
 *  - no customer balance below zero
 *  - every journal entry balances, cached balances equal the postings (reconciliation clean)
 *  - money is conserved: customers + held withdrawals = everything deposited
 *  - repeated requests had no extra effect
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../src/repo.ts';
import { MoneyService, type MoneyActor } from '../src/service.ts';
import { DemoPsp } from '../src/psp.ts';
import { testDb, newUser, pool } from './db.ts';

const OPS = Number(process.env.STRESS_OPS ?? 10_000);
const db = await testDb();
after(async () => { await db?.close(); });

test(`${OPS} concurrent money operations: no double spend, ledger balances`, { skip: !db && 'needs PostgreSQL', timeout: 30 * 60_000 }, async () => {
  const repo = new LedgerRepo(db!.query);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const svc = new MoneyService({ repo, providers: [psp], controls: { paused: () => false, flag: () => false }, approvalLimitMinor: { USD: 1_000_000n } });
  const key = () => randomBytes(16).toString('hex');

  // 50 customers, wallet + one trading account each, 20,000.00 deposited through the real flow
  // (enough that most operations really move money; overdraft attempts still happen).
  const people: { actor: MoneyActor; wallet: string; trading: string }[] = [];
  for (let i = 0; i < 50; i++) {
    const user = await newUser(db!.raw);
    const actor: MoneyActor = { user, reauthOk: true, withdrawalLockedUntil: null };
    const tid = String((await db!.raw(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server)
      VALUES ($1, $2, 'real', 'standard', 'mt5', 'USD', 500, 'scrypt$x', 'Helogen-Real') RETURNING id`, [user.id, String(10_000_000 + i)]))[0]!.id);
    const accs = await svc.accounts(actor, [{ id: tid, number: String(i), currency: 'USD', status: 'active', nickname: '', typeName: 'Standard' }]);
    const wallet = accs.find((a) => a.kind === 'wallet')!.id;
    const trading = accs.find((a) => a.tradingAccountId === tid)!.id;
    const d = await svc.startDeposit(actor, { accountId: wallet, amount: '20000', method: 'demo_bank', idempotencyKey: key() });
    if (!d.ok) throw new Error('deposit failed');
    const hook = psp.finishPayment(d.deposit.providerRef!, true)!;
    assert.equal(await svc.handleWebhook('demo', hook.body, { signature: hook.headers['x-demo-signature'], timestamp: hook.headers['x-demo-timestamp'] }), 'ok');
    people.push({ actor, wallet, trading });
  }
  const deposited = 50n * 2_000_000n;

  // Random but reproducible mix of operations.
  let seed = 42;
  const rnd = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % n; };
  const done: { key: string; run: () => Promise<unknown> }[] = [];
  const withdrawals: { actor: MoneyActor; id: () => string | undefined }[] = [];
  const ops: (() => Promise<string>)[] = [];
  for (let i = 0; i < OPS; i++) {
    const p = people[rnd(people.length)]!;
    const kind = rnd(100);
    if (kind < 10 && done.length) {
      const again = done[rnd(done.length)]!; // the same request again (double click, retry, replay)
      ops.push(async () => { await again.run(); return 'repeat'; });
      continue;
    }
    const k = key();
    const amount = `${1 + rnd(300)}.${String(rnd(100)).padStart(2, '0')}`;
    let run: () => Promise<{ ok: boolean; code?: string }>;
    if (kind < 45) run = () => svc.transfer(p.actor, { fromId: p.wallet, toId: p.trading, amount, idempotencyKey: k });
    else if (kind < 75) run = () => svc.transfer(p.actor, { fromId: p.trading, toId: p.wallet, amount, idempotencyKey: k });
    else if (kind < 92) {
      let wid: string | undefined;
      run = async () => { const r = await svc.requestWithdrawal(p.actor, { accountId: rnd(2) ? p.wallet : p.trading, amount, route: 'Test bank •••• 0001', idempotencyKey: k }); if (r.ok) wid = r.withdrawal.id; return r; };
      withdrawals.push({ actor: p.actor, id: () => wid });
    } else {
      run = async () => { const w = withdrawals[rnd(Math.max(withdrawals.length, 1))]; const id = w?.id(); return id ? svc.cancelWithdrawal(w!.actor, id) : { ok: false, code: 'none' }; };
    }
    done.push({ key: k, run });
    ops.push(async () => { const r = await run(); return r.ok ? 'ok' : r.code ?? 'fail'; });
  }

  const t0 = Date.now();
  const results = await pool(ops, 64);
  const seconds = (Date.now() - t0) / 1000;
  const tally: Record<string, number> = {};
  for (const r of results) tally[r] = (tally[r] ?? 0) + 1;
  console.log(`[stress] ${OPS} ops in ${seconds.toFixed(1)} s (${Math.round(OPS / seconds)}/s): ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(", ")}`);

  const negative = await db!.raw(`SELECT count(*) AS n FROM ledger_balances WHERE NOT allow_negative AND balance < 0`, []);
  assert.equal(Number(negative[0]!.n), 0, 'no customer balance below zero');
  const rec = await svc.reconcile();
  assert.deepEqual(rec.problems, [], rec.problems.join('; '));
  const customers = BigInt(String((await db!.raw(`SELECT coalesce(sum(b.balance), 0) AS s FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id WHERE a.kind IN ('wallet', 'trading')`, []))[0]!.s));
  const held = BigInt(String((await db!.raw(`SELECT coalesce(sum(b.balance), 0) AS s FROM ledger_balances b JOIN ledger_accounts a ON a.id = b.account_id WHERE a.kind = 'withdrawal_hold'`, []))[0]!.s));
  const paidOut = BigInt(String((await db!.raw(`SELECT coalesce(sum(amount_minor), 0) AS s FROM withdrawals WHERE status = 'completed'`, []))[0]!.s));
  assert.equal(customers + held + paidOut, deposited, 'money is conserved: nothing created, nothing lost');
  const transfers = Number((await db!.raw(`SELECT count(*) AS n FROM transfers`, []))[0]!.n);
  const okTransfers = results.filter((r) => r === 'ok').length;
  assert.ok(transfers <= okTransfers, 'repeats did not create extra transfers');
  assert.ok((tally.ok ?? 0) > OPS * (OPS >= 1000 ? 0.5 : 0.3), `most operations really moved money (${tally.ok ?? 0} of ${OPS})`);
});

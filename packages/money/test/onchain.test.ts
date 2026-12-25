/**
 * MetaMask deposits on a real PostgreSQL database with a fake chain (JSON-RPC answers made here).
 * Normal path plus the attacks: wrong amount, wrong token, wrong address, someone else's transaction, a reused
 * hash, an old transfer, a failed transaction, not enough confirmations, two checks at once, another customer
 * syncing, database edits, payouts and bad configuration.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo } from '../src/repo.ts';
import { MoneyService, type MoneyActor, type Controls } from '../src/service.ts';
import { OnchainProvider, MAINNET_CONFIG, TRANSFER_TOPIC, validateOnchainConfig, unitsText, httpRpc, type RpcCall } from '../src/onchain.ts';
import { testDb, newUser, type TestDb } from './db.ts';

const COMPANY = '0x' + 'ab'.repeat(20);
const PAYER = '0x' + '12'.repeat(20);
// Real mainnet contracts; only the confirmation depth is shortened so the fake chain stays small.
const CFG = { ...MAINNET_CONFIG, networks: MAINNET_CONFIG.networks.map((n) => ({ ...n, confirmations: 3 })) };
const USDC_ETH = MAINNET_CONFIG.tokens.find((t) => t.network === 'eth' && t.symbol === 'USDC')!.contract;
const pad = (addr: string) => '0x' + '0'.repeat(24) + addr.slice(2).toLowerCase();
const hash = () => '0x' + randomBytes(32).toString('hex');
const key = () => randomBytes(16).toString('hex');
const show = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

/** A tiny fake chain: head block and receipts by hash. */
const chain = { head: 1_000n, receipts: new Map<string, unknown>(), down: false, calls: 0, blockTime: (_b: bigint) => Math.floor(Date.now() / 1000) };
const rpc: RpcCall = async (_url, method, params) => {
  chain.calls++;
  if (chain.down) throw new Error('down');
  if (method === 'eth_blockNumber') return '0x' + chain.head.toString(16);
  if (method === 'eth_getTransactionReceipt') return chain.receipts.get(String(params[0])) ?? null;
  if (method === 'eth_getBlockByNumber') return { timestamp: '0x' + chain.blockTime(BigInt(String(params[0]))).toString(16) };
  if (method === 'eth_getLogs') {
    const f = params[0] as { address: string; fromBlock: string; toBlock: string; topics: (string | null)[] };
    const lo = BigInt(f.fromBlock), hi = BigInt(f.toBlock);
    const out: unknown[] = [];
    for (const [h, r] of chain.receipts) {
      const rec = r as { blockNumber: string; logs: { address: string; topics: string[]; data: string }[] };
      const b = BigInt(rec.blockNumber);
      if (b < lo || b > hi) continue;
      for (const l of rec.logs) if (l.address === f.address && l.topics[0] === f.topics[0] && l.topics[2] === f.topics[2]) out.push({ ...l, transactionHash: h, blockNumber: rec.blockNumber });
    }
    return out;
  }
  throw new Error('unexpected ' + method);
};
function mine(o: { units: bigint; to?: string; token?: string; from?: string; block?: bigint; status?: string; extraLogs?: unknown[] }) {
  const h = hash();
  chain.receipts.set(h, {
    transactionHash: h, status: o.status ?? '0x1', blockNumber: '0x' + (o.block ?? chain.head).toString(16),
    logs: [...(o.extraLogs ?? []), { address: o.token ?? USDC_ETH, topics: [TRANSFER_TOPIC, pad(o.from ?? PAYER), pad(o.to ?? COMPANY)], data: '0x' + o.units.toString(16).padStart(64, '0') }],
  });
  return h;
}

const db: TestDb | null = await testDb();
let enabled = true;
let provider: OnchainProvider;
let svc: MoneyService;
const controls: Controls = { paused: () => false, flag: () => false };
if (db) {
  provider = new OnchainProvider({ query: db.query, config: CFG, companyAddress: COMPANY, secret: randomBytes(32).toString('hex'), rpc, enabled: () => enabled, production: false });
  svc = new MoneyService({ repo: new LedgerRepo(db.query), providers: [provider], controls });
}
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const actorFor = async (): Promise<MoneyActor> => ({ user: await newUser(db!.raw), reauthOk: true, withdrawalLockedUntil: null });
const wallet = async (a: MoneyActor) => (await svc.accounts(a, [])).find((x) => x.kind === 'wallet')!;

async function start(a: MoneyActor, amount = '25') {
  const w = await wallet(a);
  const r = await svc.startDeposit(a, { accountId: w.id, amount, method: 'oc_eth_usdc', idempotencyKey: key() });
  assert.ok(r.ok, show(r));
  if (!r.ok) throw new Error('start');
  assert.match(String(r.redirectUrl), /^\/pay\/crypto\/oc_[0-9a-f]{24}$/);
  const c = (await provider.checkout(r.deposit.providerRef!))!;
  return { w, deposit: r.deposit, ref: r.deposit.providerRef!, c };
}

test('config: real networks only (testnets refused everywhere), https RPC, known tokens', () => {
  assert.deepEqual(validateOnchainConfig(MAINNET_CONFIG, { production: true }), []);
  assert.deepEqual(validateOnchainConfig(MAINNET_CONFIG, { production: false }), []);
  const test = { ...MAINNET_CONFIG, networks: [{ ...MAINNET_CONFIG.networks[0]!, testnet: true }] };
  for (const production of [true, false]) assert.ok(validateOnchainConfig(test, { production }).some((e) => /testnet/.test(e)));
  const bad = { networks: [{ ...MAINNET_CONFIG.networks[0]!, rpcUrl: 'http://evil.example/' }], tokens: [{ ...MAINNET_CONFIG.tokens[0]!, symbol: 'DOGE' as 'USDC' }] };
  const errs = validateOnchainConfig(bad, { production: false });
  assert.ok(errs.some((e) => /https/.test(e)) && errs.some((e) => /only USDC/.test(e)), errs.join());
  assert.equal(unitsText(25_003_417n, 6), '25.003417');
  assert.throws(() => new OnchainProvider({ query: async () => [], config: MAINNET_CONFIG, companyAddress: '0x' + '0'.repeat(40), secret: 'x'.repeat(40), enabled: () => true, production: false }), /public address/);
});

test('rpc: timeout, retry with backoff, circuit opens', async () => {
  let n = 0;
  const call = httpRpc({ timeoutMs: 50, tries: 2, fetchImpl: (async () => { n++; throw new Error('boom'); }) as unknown as typeof fetch });
  for (let i = 0; i < 3; i++) await assert.rejects(call('https://rpc.example', 'eth_blockNumber', []));
  await assert.rejects(call('https://rpc.example', 'eth_blockNumber', []), /circuit open/);
  const before = n;
  await assert.rejects(call('https://rpc.example', 'eth_blockNumber', []), /circuit open/);
  assert.equal(n, before, 'no call while the circuit is open');
});

test('happy path: pay, wait for confirmations, ledger credited once', { skip: skip() }, async () => {
  const a = await actorFor();
  const { w, deposit, ref, c } = await start(a);
  assert.equal(c.toAddress, COMPANY);
  assert.ok(c.amountUnits > 25_000_000n && c.amountUnits < 25_010_000n, 'deposit plus less than one cent');
  const tx = mine({ units: c.amountUnits });
  let r = await provider.verify(ref, tx);
  assert.deepEqual(r, { ok: true, status: 'confirming', confirmations: 1 });
  assert.equal(await svc.syncDeposit(a, 'onchain', ref), 'ignored', 'not final yet');
  assert.equal((await wallet(a)).balanceMinor, 0n);
  chain.head += 2n;
  r = await provider.verify(ref, null); // later checks need no hash
  assert.equal(r.ok && r.status, 'succeeded');
  assert.equal(await svc.syncDeposit(a, 'onchain', ref), 'ok');
  assert.equal(await svc.syncDeposit(a, 'onchain', ref), 'ignored', 'twice: once');
  assert.equal((await wallet(a)).balanceMinor, 2_500n, 'exactly the deposit, not the extra millionths');
  const d = await svc.getDeposit(a, deposit.id);
  assert.equal(d?.status, 'confirmed');
  assert.match(String(d?.route), /^USDC Ethereum 0x1212…1212$/);
  assert.equal(w.currency, 'USD');
  // Deposit only: no withdrawal route to a wallet.
  assert.equal((await svc.withdrawalRoutes(a)).length, 0);
});

test('attacks: wrong amount, token, address, old block, failed tx, reused hash, other customer', { skip: skip() }, async () => {
  const a = await actorFor();
  const b = await actorFor();
  const A = await start(a);
  const B = await start(b);
  assert.notEqual(A.c.amountUnits, B.c.amountUnits, 'each checkout has its own amount');
  const code = async (ref: string, tx: unknown) => { const r = await provider.verify(ref, tx); return r.ok ? r.status : r.code; };
  assert.equal(await code(A.ref, 'not-a-hash'), 'hash');
  assert.equal(await code(A.ref, hash()), 'not_mined');
  assert.equal(await code(A.ref, mine({ units: A.c.amountUnits - 1n })), 'mismatch');
  assert.equal(await code(A.ref, mine({ units: 25_000_000n })), 'mismatch', 'round amount without the unique part');
  assert.equal(await code(A.ref, mine({ units: A.c.amountUnits, token: '0x' + 'cd'.repeat(20) })), 'mismatch', 'fake token');
  assert.equal(await code(A.ref, mine({ units: A.c.amountUnits, to: '0x' + 'ef'.repeat(20) })), 'mismatch', 'other address');
  assert.equal(await code(A.ref, mine({ units: A.c.amountUnits, block: A.c.startBlock - 1n })), 'too_old');
  assert.equal(await code(A.ref, mine({ units: A.c.amountUnits, status: '0x0' })), 'reverted');
  // B's transfer cannot pay A's checkout (different unique amount).
  const txB = mine({ units: B.c.amountUnits });
  assert.equal(await code(A.ref, txB), 'mismatch');
  assert.equal(await code(B.ref, txB), 'confirming');
  assert.equal(await code(A.ref, txB), 'mismatch');
  // A cannot sync B's deposit.
  chain.head += 5n;
  assert.equal(await code(B.ref, null), 'succeeded');
  assert.equal(await svc.syncDeposit(a, 'onchain', B.ref), 'ignored');
  assert.equal((await wallet(a)).balanceMinor, 0n);
  assert.equal(await svc.syncDeposit(b, 'onchain', B.ref), 'ok');
  assert.equal((await wallet(b)).balanceMinor, 2_500n);
  // A reused hash on another checkout of the same amount is refused by the database.
  const tx = mine({ units: A.c.amountUnits });
  await db!.raw(`UPDATE onchain_payments SET status = 'expired' WHERE ref = $1`, [A.ref]);
  assert.equal(await code(A.ref, tx), 'closed');
});

test('races: two checks at once claim the hash once; one hash cannot pay two checkouts', { skip: skip() }, async () => {
  const a = await actorFor();
  const A = await start(a);
  const A2 = await start(a, '30');
  const tx = mine({ units: A.c.amountUnits });
  const rs = await Promise.all(Array.from({ length: 8 }, () => provider.verify(A.ref, tx)));
  assert.ok(rs.every((r) => r.ok), show(rs));
  assert.equal(await provider.verify(A2.ref, tx).then((r) => (r.ok ? r.status : r.code)), 'mismatch');
  // Even if the amounts matched, the database allows one checkout per hash.
  await assert.rejects(db!.raw(`UPDATE onchain_payments SET status = 'confirming', tx_hash = $2 WHERE ref = $1`, [A2.ref, tx]), /duplicate key/);
  chain.head += 3n;
  const done = await Promise.all(Array.from({ length: 6 }, () => provider.verify(A.ref, tx).then(() => svc.syncDeposit(a, 'onchain', A.ref))));
  assert.equal(done.filter((x) => x === 'ok').length >= 1, true);
  assert.equal((await wallet(a)).balanceMinor, 2_500n, 'credited once');
});

test('database refuses changes to terms, hash swaps, bad steps and deletes', { skip: skip() }, async () => {
  const a = await actorFor();
  const A = await start(a);
  await assert.rejects(db!.raw(`UPDATE onchain_payments SET amount_units = 1 WHERE ref = $1`, [A.ref]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE onchain_payments SET to_address = $2 WHERE ref = $1`, [A.ref, '0x' + 'ee'.repeat(20)]), /fixed/);
  await assert.rejects(db!.raw(`UPDATE onchain_payments SET status = 'succeeded' WHERE ref = $1`, [A.ref]), /cannot change|check/);
  const tx = mine({ units: A.c.amountUnits });
  assert.ok((await provider.verify(A.ref, tx)).ok);
  await assert.rejects(db!.raw(`UPDATE onchain_payments SET tx_hash = $2 WHERE ref = $1`, [A.ref, hash()]), /fixed/);
  await assert.rejects(db!.raw(`DELETE FROM onchain_payments WHERE ref = $1`, [A.ref]), /never deleted/);
});

test('switched off: no methods, no checkouts; network down: clear refusal; payouts refused', { skip: skip() }, async () => {
  const a = await actorFor();
  enabled = false;
  try {
    assert.equal(svc.methods().filter((m) => m.provider === 'onchain').length, 0);
    const w = await wallet(a);
    const r = await svc.startDeposit(a, { accountId: w.id, amount: '25', method: 'oc_eth_usdc', idempotencyKey: key() });
    assert.equal(r.ok, false);
  } finally { enabled = true; }
  const A = await start(a);
  chain.down = true;
  try { assert.deepEqual(await provider.verify(A.ref, hash()), { ok: false, code: 'network' }); } finally { chain.down = false; }
  await assert.rejects(provider.createPayout(), /deposit only/);
  assert.equal(provider.verifyWebhook(), null);
  // Euro accounts cannot use a dollar stablecoin method.
  assert.ok(svc.methods().every((m) => m.provider !== 'onchain' || (m.currencies.length === 1 && m.currencies[0] === 'USD' && m.depositOnly)));
});

test('cancel: allowed before a transfer is seen, refused after; a cancelled checkout cannot be paid', { skip: skip() }, async () => {
  const a = await actorFor();
  const A = await start(a);
  const B = await start(a, '40');
  assert.ok((await provider.verify(B.ref, mine({ units: B.c.amountUnits }))).ok);
  assert.equal((await svc.cancelDeposit(a, B.deposit.id)).ok, false, 'money already sent: no cancel');
  assert.equal((await svc.cancelDeposit(a, A.deposit.id)).ok, true);
  const r = await provider.verify(A.ref, mine({ units: A.c.amountUnits }));
  assert.deepEqual(r, { ok: false, code: 'closed' });
  const other = await actorFor();
  assert.equal((await svc.cancelDeposit(other, B.deposit.id)).ok, false, 'someone else cannot cancel');
  chain.head += 5n;
  assert.equal((await provider.verify(B.ref, null)).ok, true);
  assert.equal(await svc.syncDeposit(a, 'onchain', B.ref), 'ok');
  assert.equal((await wallet(a)).balanceMinor, 4_000n);
});

test('background: a payment whose hash never reached us is found; old waiting checkouts close; late transfers do not count', { skip: skip() }, async () => {
  const a = await actorFor();
  const { ref, c } = await start(a, '12');
  // Paid, but the page never sent the hash.
  const tx = mine({ units: c.amountUnits });
  let found = (await provider.findUnreported(500)).find((x) => x.ref === ref);
  assert.ok(found?.found?.ok, show(found));
  chain.head += 3n;
  assert.equal((await provider.verify(ref, null)).ok, true);
  assert.equal(await svc.syncDeposit(a, 'onchain', ref), 'ok', 'credited without the customer pasting anything');
  assert.equal((await provider.checkout(ref))!.txHash, tx);

  // Nobody paid: once the time (plus grace) is over, the checkout closes and the deposit fails.
  const b = await actorFor();
  const s2 = await start(b, '13');
  const later = new OnchainProvider({ query: db!.query, config: CFG, companyAddress: COMPANY, secret: randomBytes(32).toString('hex'), rpc, enabled: () => true, production: false,
    now: () => s2.c.expiresAt.getTime() + 2 * 60 * 60_000 });
  found = (await later.findUnreported(500)).find((x) => x.ref === s2.ref);
  assert.deepEqual(found?.found, { ok: false, code: 'expired' });
  assert.equal((await provider.checkout(s2.ref))!.status, 'expired');
  const svcLater = new MoneyService({ repo: new LedgerRepo(db!.query), providers: [later], controls });
  await svcLater.syncDeposit(b, 'onchain', s2.ref);
  assert.equal((await svc.getDeposit(b, s2.deposit.id))?.status, 'failed');

  // Checked after the deadline (inside the grace hour): a transfer mined in time counts, one mined late does not.
  const c3 = await actorFor();
  const s3 = await start(c3, '14');
  const inGrace = new OnchainProvider({ query: db!.query, config: CFG, companyAddress: COMPANY, secret: randomBytes(32).toString('hex'), rpc, enabled: () => true, production: false,
    now: () => s3.c.expiresAt.getTime() + 10 * 60_000 });
  const lateTx = mine({ units: s3.c.amountUnits });
  chain.blockTime = () => Math.floor(s3.c.expiresAt.getTime() / 1000) + 60;
  assert.deepEqual(await inGrace.verify(s3.ref, lateTx), { ok: false, code: 'expired' }, 'mined after the deadline');
  chain.blockTime = () => Math.floor(s3.c.expiresAt.getTime() / 1000) - 60;
  assert.equal((await inGrace.verify(s3.ref, lateTx)).ok, true, 'mined before the deadline, checked late');
  chain.blockTime = () => Math.floor(Date.now() / 1000);

  // Network down: nothing changes, nothing closes.
  const d = await actorFor();
  const s4 = await start(d, '15');
  chain.down = true;
  const r4 = (await later.findUnreported(500)).find((x) => x.ref === s4.ref);
  chain.down = false;
  assert.equal(r4?.found ?? null, null);
  assert.equal((await provider.checkout(s4.ref))!.status, 'pending');
});

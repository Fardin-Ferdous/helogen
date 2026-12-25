/**
 * MetaMask deposits (Phase 10 step 7): stablecoins on real EVM networks (mainnets only; testnets are refused).
 *
 * How a deposit works:
 *  1. The customer starts a deposit (amount in USD). The checkout asks for a UNIQUE token amount: the deposit plus
 *     a few millionths of a coin (random, never shown as money), so one transfer on the chain matches one checkout.
 *     The current block number is saved: transfers mined before the checkout never count.
 *  2. MetaMask (in the customer's browser) sends the token to the company's PUBLIC address. Helogen never holds or
 *     asks for a private key or seed phrase; payouts to wallets are not automatic (deposit only).
 *  3. The browser tells us the transaction hash. The server reads the receipt from the network itself and checks:
 *     mined successfully, on the right network, in or after the start block, a Transfer log of the right token
 *     contract, to the company address, for exactly the checkout amount, with enough confirmations.
 *     A transaction hash can be used once on each network (database unique index).
 *  4. Then the normal deposit path credits the ledger (MoneyService re-reads the result from this provider).
 * Rule 14: stablecoins count 1:1 with USD (rate 1 saved with the method name); the extra millionths are not credited.
 * Rule 15: every network call has a timeout, retries with backoff and a circuit breaker per network.
 */
import { randomBytes, createHmac } from 'node:crypto';
import type { Query } from '@helogen/identity';
import type { PaymentMethod, PaymentProvider, ProviderPayment, WebhookEvent } from './psp.ts';

export interface OnchainNetwork {
  /** Short id used in method ids: lowercase letters and digits. */
  key: string;
  /** Shown to the customer, e.g. "Ethereum Sepolia". */
  name: string;
  /** Network label for the logo, e.g. "Ethereum", "Base", "Arbitrum", "Polygon". */
  family: string;
  chainId: number;
  rpcUrl: string;
  explorerTxUrl?: string;
  confirmations: number;
  testnet: boolean;
}
export interface OnchainToken { network: string; symbol: 'USDC' | 'USDT'; contract: string; decimals: number }
export interface OnchainConfig { networks: readonly OnchainNetwork[]; tokens: readonly OnchainToken[] }

/**
 * Real networks for MetaMask deposits (owner's decision, 2026-12-08: a real system, no test networks).
 * Token contracts are the same chain-checked ones as the wallet page (apps/client-app/lib/wallet/mainnets.ts, checked
 * on 2026-12-08 with each token's symbol() and decimals()). Change them only after the same check: a wrong contract
 * would credit the wrong token. Confirmations: blocks to wait before money is credited (reorganisation safety).
 * CRYPTO_NETWORKS_JSON may replace this (for example an RPC with a provider key); test networks are refused.
 */
export const MAINNET_CONFIG: OnchainConfig = {
  networks: [
    { key: 'eth', name: 'Ethereum', family: 'Ethereum', chainId: 1, rpcUrl: 'https://ethereum-rpc.publicnode.com', explorerTxUrl: 'https://etherscan.io/tx/', confirmations: 12, testnet: false },
    { key: 'bsc', name: 'BNB Smart Chain', family: 'BNB', chainId: 56, rpcUrl: 'https://bsc-dataseed.bnbchain.org', explorerTxUrl: 'https://bscscan.com/tx/', confirmations: 15, testnet: false },
    { key: 'polygon', name: 'Polygon', family: 'Polygon', chainId: 137, rpcUrl: 'https://polygon-bor-rpc.publicnode.com', explorerTxUrl: 'https://polygonscan.com/tx/', confirmations: 64, testnet: false },
    { key: 'arbitrum', name: 'Arbitrum One', family: 'Arbitrum', chainId: 42161, rpcUrl: 'https://arb1.arbitrum.io/rpc', explorerTxUrl: 'https://arbiscan.io/tx/', confirmations: 20, testnet: false },
    { key: 'base', name: 'Base', family: 'Base', chainId: 8453, rpcUrl: 'https://mainnet.base.org', explorerTxUrl: 'https://basescan.org/tx/', confirmations: 20, testnet: false },
    { key: 'op', name: 'OP Mainnet', family: 'Optimism', chainId: 10, rpcUrl: 'https://mainnet.optimism.io', explorerTxUrl: 'https://optimistic.etherscan.io/tx/', confirmations: 20, testnet: false },
  ],
  tokens: [
    { network: 'eth', symbol: 'USDT', contract: '0xdac17f958d2ee523a2206206994597c13d831ec7', decimals: 6 },
    { network: 'eth', symbol: 'USDC', contract: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6 },
    { network: 'bsc', symbol: 'USDT', contract: '0x55d398326f99059ff775485246999027b3197955', decimals: 18 },
    { network: 'bsc', symbol: 'USDC', contract: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18 },
    { network: 'polygon', symbol: 'USDT', contract: '0xc2132d05d31c914a87c6611c10748aeb04b58e8f', decimals: 6 },
    { network: 'polygon', symbol: 'USDC', contract: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6 },
    { network: 'arbitrum', symbol: 'USDT', contract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', decimals: 6 },
    { network: 'arbitrum', symbol: 'USDC', contract: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6 },
    { network: 'base', symbol: 'USDC', contract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 },
    { network: 'op', symbol: 'USDT', contract: '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58', decimals: 6 },
    { network: 'op', symbol: 'USDC', contract: '0x0b2c639c533813f4aa9d7837caf62653d097ff85', decimals: 6 },
  ],
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const CHECKOUT_MS = 24 * 60 * 60_000;
/** A waiting checkout is closed this long after its time ran out (the background check looks for a payment first). */
const EXPIRE_GRACE_MS = 60 * 60_000;
/** Largest block range one log search may ask a node for (public nodes refuse big ranges). */
const LOG_SPAN = 5_000n;

/** Checks a configuration (from code or env JSON). Returns the problems, or [] when it is good. */
export function validateOnchainConfig(c: OnchainConfig, _opts?: { production: boolean }): string[] {
  const errs: string[] = [];
  const keys = new Set<string>();
  for (const n of c.networks) {
    if (!/^[a-z][a-z0-9]{1,11}$/.test(n.key)) errs.push(`network key ${n.key}`);
    if (keys.has(n.key)) errs.push(`network ${n.key} twice`);
    keys.add(n.key);
    if (!Number.isSafeInteger(n.chainId) || n.chainId <= 0) errs.push(`chainId ${n.key}`);
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s]*)?$/i.test(n.rpcUrl)) errs.push(`rpcUrl ${n.key} must be https`);
    if (!Number.isInteger(n.confirmations) || n.confirmations < 1 || n.confirmations > 200) errs.push(`confirmations ${n.key}`);
    // Real networks only (owner, 2026-12-08): a test network is refused everywhere, not only in production.
    if (n.testnet) errs.push(`testnet ${n.key} not allowed`);
  }
  for (const t of c.tokens) {
    if (!keys.has(t.network)) errs.push(`token network ${t.network}`);
    if (t.symbol !== 'USDC' && t.symbol !== 'USDT') errs.push(`token ${t.symbol}: only USDC and USDT`);
    if (!ADDRESS.test(t.contract)) errs.push(`token contract ${t.network}`);
    if (!Number.isInteger(t.decimals) || t.decimals < 2 || t.decimals > 24) errs.push(`token decimals ${t.network}`);
  }
  return errs;
}

/* ---------------- JSON-RPC with timeout, retry and circuit breaker ---------------- */
export type RpcCall = (rpcUrl: string, method: string, params: unknown[]) => Promise<unknown>;

class Breaker {
  private fails = 0;
  private openUntil = 0;
  constructor(private readonly limit = 5, private readonly coolMs = 30_000) {}
  ready(now: number) { return now >= this.openUntil; }
  ok() { this.fails = 0; }
  bad(now: number) { if (++this.fails >= this.limit) { this.openUntil = now + this.coolMs; this.fails = 0; } }
}

export function httpRpc(opts: { timeoutMs?: number; tries?: number; fetchImpl?: typeof fetch } = {}): RpcCall {
  const breakers = new Map<string, Breaker>();
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const tries = opts.tries ?? 3;
  const f = opts.fetchImpl ?? fetch;
  return async (rpcUrl, method, params) => {
    const b = breakers.get(rpcUrl) ?? new Breaker();
    breakers.set(rpcUrl, b);
    if (!b.ready(Date.now())) throw new Error('network unavailable (circuit open)');
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await f(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
        if (!res.ok) throw new Error(`rpc http ${res.status}`);
        const text = await res.text();
        if (text.length > 2_000_000) throw new Error('rpc answer too large');
        const body = JSON.parse(text) as { result?: unknown; error?: { message?: string } };
        if (body.error) throw new Error(`rpc error`);
        b.ok();
        return body.result ?? null;
      } catch (e) {
        last = e;
        b.bad(Date.now());
        if (!b.ready(Date.now())) break;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 250 * 2 ** i));
      }
    }
    throw last instanceof Error ? last : new Error('rpc failed');
  };
}

const hexToBig = (h: unknown): bigint | null => (typeof h === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(h) ? BigInt(h) : null);
const topicAddress = (t: unknown): string | null => (typeof t === 'string' && /^0x0{24}[0-9a-fA-F]{40}$/.test(t) ? `0x${t.slice(26).toLowerCase()}` : null);

/** Token units for a USD amount in cents: cents × 10^(decimals − 2). */
export function unitsForCents(cents: bigint, decimals: number): bigint { return cents * 10n ** BigInt(decimals - 2); }
/** Token units as text, e.g. 10003417n with 6 decimals → "10.003417". */
export function unitsText(units: bigint, decimals: number): string {
  const s = units.toString().padStart(decimals + 1, '0');
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}

export interface CheckoutView {
  ref: string; depositId: string; status: 'pending' | 'confirming' | 'succeeded' | 'failed' | 'expired';
  network: OnchainNetwork; token: OnchainToken; toAddress: string; amountUnits: bigint; amountText: string;
  txHash: string | null; expiresAt: Date; startBlock: bigint;
}
export type VerifyResult =
  | { ok: true; status: 'succeeded' | 'confirming'; confirmations: number }
  | { ok: false; code: 'not_found' | 'hash' | 'used' | 'not_mined' | 'reverted' | 'mismatch' | 'too_old' | 'expired' | 'network' | 'closed' };

export const ONCHAIN_MESSAGES: Record<Exclude<VerifyResult, { ok: true }>['code'], string> = {
  not_found: 'This payment was not found.',
  hash: 'Paste the transaction hash: 0x and 64 letters or digits.',
  used: 'This transaction is already used for another deposit.',
  not_mined: 'The network has not confirmed this transaction yet. Please wait a minute.',
  reverted: 'This transaction failed on the network. No money moved.',
  mismatch: 'This transaction does not send the exact amount to our address on this network.',
  too_old: 'This transaction was sent before this deposit started.',
  expired: 'This deposit has expired. Please start a new one.',
  network: 'We cannot reach the network right now. Please try again shortly.',
  closed: 'This deposit is already finished.',
};

const okAddress = (a: string) => ADDRESS.test(a) && !/^0x0{40}$/i.test(a);

export class OnchainProvider implements PaymentProvider {
  readonly id = 'onchain';
  private readonly allMethods: PaymentMethod[];
  private readonly byMethod = new Map<string, { network: OnchainNetwork; token: OnchainToken }>();
  private readonly address: () => string | null;

  constructor(private readonly cfg: {
    /** The company's PUBLIC address: fixed, or read on every call (set in the Admin CMS; null = deposits off). */
    query: Query; config: OnchainConfig; companyAddress: string | (() => string | null); secret: string; rpc?: RpcCall;
    /** Read on every call, so the admin flag can switch the method list on and off at once. */
    enabled: () => boolean; production: boolean; now?: () => number;
  }) {
    if (typeof cfg.companyAddress === 'string' && !okAddress(cfg.companyAddress)) throw new Error('company wallet address is not a valid public address');
    if (cfg.secret.length < 32) throw new Error('onchain secret must be at least 32 characters');
    const errs = validateOnchainConfig(cfg.config, { production: cfg.production });
    if (errs.length) throw new Error(`onchain config: ${errs.join('; ')}`);
    const fixed = typeof cfg.companyAddress === 'string' ? cfg.companyAddress.toLowerCase() : null;
    const read = typeof cfg.companyAddress === 'function' ? cfg.companyAddress : null;
    this.address = () => { const a = fixed ?? read?.() ?? null; return a && okAddress(a) ? a.toLowerCase() : null; };
    this.allMethods = [];
    for (const t of cfg.config.tokens) {
      const n = cfg.config.networks.find((x) => x.key === t.network)!;
      const id = `oc_${n.key}_${t.symbol.toLowerCase()}`;
      this.byMethod.set(id, { network: n, token: { ...t, contract: t.contract.toLowerCase() } });
      this.allMethods.push({ id, provider: this.id, kind: 'crypto', name: `${t.symbol} on ${n.name}${n.testnet ? ' (test)' : ''} via MetaMask`, currencies: ['USD'],
        minMinor: 1_000n, maxMinor: 10_000_000n, processingTime: `${n.confirmations} confirmations`, capToDeposits: false, depositOnly: true, asset: t.symbol, network: n.family });
    }
  }

  get methods(): readonly PaymentMethod[] { return this.cfg.enabled() && this.address() ? this.allMethods : []; }
  private rpc(n: OnchainNetwork, method: string, params: unknown[]) { return (this.cfg.rpc ?? defaultRpc())(n.rpcUrl, method, params); }
  private now() { return this.cfg.now ? this.cfg.now() : Date.now(); }

  async createCheckout(p: { depositId: string; amountMinor: bigint; currency: string; method: string }) {
    const m = this.byMethod.get(p.method);
    const to = this.address();
    if (!m || p.currency !== 'USD' || !this.cfg.enabled() || !to) throw new Error('onchain method not available');
    const head = hexToBig(await this.rpc(m.network, 'eth_blockNumber', []));
    if (head === null) throw new Error('bad block number');
    const base = unitsForCents(p.amountMinor, m.token.decimals);
    const span = 10n ** BigInt(Math.max(0, m.token.decimals - 2)); // extra below one cent
    for (let i = 0; i < 20; i++) {
      const ref = `oc_${randomBytes(12).toString('hex')}`;
      const extra = 1n + (BigInt(`0x${randomBytes(6).toString('hex')}`) % (span > 1n ? span - 1n : 1n));
      const rows = await this.cfg.query(
        `INSERT INTO onchain_payments (ref, deposit_id, method, chain_id, token_contract, to_address, amount_units, start_block, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8, now() + ($9::bigint * interval '1 millisecond'))
         ON CONFLICT DO NOTHING RETURNING ref`,
        [ref, p.depositId, p.method, m.network.chainId, m.token.contract, to, (base + extra).toString(), head.toString(), CHECKOUT_MS]);
      if (rows.length === 1) return { providerRef: ref, redirectUrl: `/pay/crypto/${ref}` };
      const same = await this.cfg.query(`SELECT ref FROM onchain_payments WHERE deposit_id = $1`, [p.depositId]);
      if (same[0]) return { providerRef: String(same[0].ref), redirectUrl: `/pay/crypto/${String(same[0].ref)}` };
    }
    throw new Error('could not pick a unique amount');
  }

  /** The checkout, for the payment page (the caller checks the deposit belongs to the signed-in customer). */
  async checkout(ref: string): Promise<CheckoutView | null> {
    if (typeof ref !== 'string' || !/^oc_[0-9a-f]{24}$/.test(ref)) return null;
    const r = (await this.cfg.query(`SELECT ref, deposit_id, method, status, to_address, amount_units::text AS units, tx_hash, expires_at, start_block FROM onchain_payments WHERE ref = $1`, [ref]))[0];
    if (!r) return null;
    const m = this.byMethod.get(String(r.method));
    if (!m) return null;
    const units = BigInt(String(r.units));
    return { ref: String(r.ref), depositId: String(r.deposit_id), status: r.status as CheckoutView['status'], network: m.network, token: m.token, toAddress: String(r.to_address),
      amountUnits: units, amountText: unitsText(units, m.token.decimals), txHash: r.tx_hash ? String(r.tx_hash) : null, expiresAt: r.expires_at instanceof Date ? r.expires_at : new Date(String(r.expires_at)), startBlock: BigInt(String(r.start_block)) };
  }

  /**
   * Checks a transaction for a checkout. Safe to call again and again (and by two requests at once): the hash is
   * claimed once (pending → confirming), then confirmations are counted until it is final (→ succeeded).
   */
  async verify(ref: string, txHashRaw: unknown): Promise<VerifyResult> {
    const c = await this.checkout(ref);
    if (!c) return { ok: false, code: 'not_found' };
    if (c.status === 'succeeded') return { ok: true, status: 'succeeded', confirmations: c.network.confirmations };
    if (c.status === 'failed' || c.status === 'expired') return { ok: false, code: 'closed' };
    const txHash = typeof txHashRaw === 'string' && TX_HASH.test(txHashRaw.trim()) ? txHashRaw.trim().toLowerCase() : c.txHash;
    if (!txHash) return { ok: false, code: 'hash' };
    if (c.txHash && c.txHash !== txHash) return { ok: false, code: 'used' };
    const late = c.status === 'pending' && c.expiresAt.getTime() < this.now();
    if (late && this.now() - c.expiresAt.getTime() > EXPIRE_GRACE_MS) {
      await this.cfg.query(`UPDATE onchain_payments SET status = 'expired' WHERE ref = $1 AND status = 'pending'`, [ref]);
      return { ok: false, code: 'expired' };
    }

    let receipt: Record<string, unknown> | null;
    let head: bigint | null;
    try {
      receipt = (await this.rpc(c.network, 'eth_getTransactionReceipt', [txHash])) as Record<string, unknown> | null;
      head = hexToBig(await this.rpc(c.network, 'eth_blockNumber', []));
    } catch { return { ok: false, code: 'network' }; }
    if (!receipt || typeof receipt !== 'object' || head === null) {
      // A claimed transaction that has disappeared (chain reorganisation) is re-checked later, never credited.
      return { ok: false, code: 'not_mined' };
    }
    const block = hexToBig(receipt.blockNumber);
    if (block === null || (receipt.transactionHash !== undefined && String(receipt.transactionHash).toLowerCase() !== txHash)) return { ok: false, code: 'not_mined' };
    if (receipt.status !== '0x1') {
      if (c.status === 'confirming') await this.cfg.query(`UPDATE onchain_payments SET status = 'failed', failure_reason = 'Transaction failed on the network' WHERE ref = $1 AND status = 'confirming'`, [ref]);
      return { ok: false, code: 'reverted' };
    }
    if (block < c.startBlock) return { ok: false, code: 'too_old' };
    // Checked after its time ran out: only a transfer mined before the deadline counts (by the block's own time).
    if (late) {
      let ts: bigint | null;
      try { ts = hexToBig(((await this.rpc(c.network, 'eth_getBlockByNumber', ['0x' + block.toString(16), false])) as Record<string, unknown> | null)?.timestamp); }
      catch { return { ok: false, code: 'network' }; }
      if (ts === null) return { ok: false, code: 'not_mined' };
      if (ts * 1000n > BigInt(c.expiresAt.getTime())) return { ok: false, code: 'expired' };
    }
    const logs = Array.isArray(receipt.logs) ? (receipt.logs as Record<string, unknown>[]) : [];
    const match = logs.find((l) => {
      const topics = Array.isArray(l.topics) ? (l.topics as unknown[]) : [];
      return String(l.address ?? '').toLowerCase() === c.token.contract
        && topics.length === 3 && String(topics[0]).toLowerCase() === TRANSFER_TOPIC
        && topicAddress(topics[2]) === c.toAddress
        && hexToBig(l.data) === c.amountUnits
        && l.removed !== true;
    });
    if (!match) return { ok: false, code: 'mismatch' };
    const from = topicAddress((match.topics as unknown[])[1]);
    if (!from) return { ok: false, code: 'mismatch' };

    if (c.status === 'pending') {
      try {
        const claimed = await this.cfg.query(`UPDATE onchain_payments SET status = 'confirming', tx_hash = $2, from_address = $3 WHERE ref = $1 AND status = 'pending' RETURNING ref`, [ref, txHash, from]);
        if (claimed.length !== 1) {
          const again = await this.checkout(ref);
          if (!again || again.txHash !== txHash) return { ok: false, code: 'used' };
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505') return { ok: false, code: 'used' };
        throw e;
      }
    }
    const confirmations = Number(head - block + 1n);
    if (confirmations < c.network.confirmations) return { ok: true, status: 'confirming', confirmations: Math.max(0, confirmations) };
    await this.cfg.query(`UPDATE onchain_payments SET status = 'succeeded', block_number = $2 WHERE ref = $1 AND status = 'confirming' AND tx_hash = $3`, [ref, block.toString(), txHash]);
    return { ok: true, status: 'succeeded', confirmations };
  }

  /**
   * Background check for waiting checkouts whose hash never reached us (page closed before MetaMask answered):
   * searches the token's Transfer logs to the company address for the checkout's exact amount since its start block,
   * then runs the normal verify (claim once, confirmations, deadline). Amounts are unique among open checkouts, so
   * one transfer can match one checkout only.
   */
  async findUnreported(limit = 50): Promise<{ ref: string; found: VerifyResult | null }[]> {
    const rows = await this.cfg.query(`SELECT ref FROM onchain_payments WHERE status = 'pending' ORDER BY updated_at LIMIT $1`, [limit]);
    const out: { ref: string; found: VerifyResult | null }[] = [];
    for (const row of rows) {
      const ref = String(row.ref);
      const c = await this.checkout(ref);
      if (!c || c.status !== 'pending') continue;
      let tx: string | null = null;
      try {
        const head = hexToBig(await this.rpc(c.network, 'eth_blockNumber', []));
        if (head === null) continue;
        // Newest blocks first, a few windows per pass (a day of blocks on a fast chain is many windows).
        for (let to = head, n = 0; to >= c.startBlock && n < 6 && !tx; n++) {
          const from = to - LOG_SPAN + 1n > c.startBlock ? to - LOG_SPAN + 1n : c.startBlock;
          const logs = await this.rpc(c.network, 'eth_getLogs', [{ address: c.token.contract, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16),
            topics: [TRANSFER_TOPIC, null, '0x' + '0'.repeat(24) + c.toAddress.slice(2)] }]);
          const hit = (Array.isArray(logs) ? (logs as Record<string, unknown>[]) : []).find((l) => hexToBig(l.data) === c.amountUnits && l.removed !== true && typeof l.transactionHash === 'string' && TX_HASH.test(l.transactionHash));
          if (hit) tx = String(hit.transactionHash).toLowerCase();
          to = from - 1n;
        }
      } catch { out.push({ ref, found: null }); continue; }
      if (tx) { out.push({ ref, found: await this.verify(ref, tx) }); continue; }
      // Nothing paid and the time (plus grace) is over: close it, so the deposit shows as not completed.
      if (this.now() - c.expiresAt.getTime() > EXPIRE_GRACE_MS) {
        await this.cfg.query(`UPDATE onchain_payments SET status = 'expired', failure_reason = 'No payment arrived in time' WHERE ref = $1 AND status = 'pending'`, [ref]);
        out.push({ ref, found: { ok: false, code: 'expired' } });
      }
    }
    return out;
  }

  /** Checkouts waiting for confirmations (for the background check). */
  async confirming(limit = 200): Promise<{ ref: string; txHash: string }[]> {
    return (await this.cfg.query(`SELECT ref, tx_hash FROM onchain_payments WHERE status = 'confirming' ORDER BY updated_at LIMIT $1`, [limit]))
      .map((r) => ({ ref: String(r.ref), txHash: String(r.tx_hash) }));
  }

  async getPayment(ref: string): Promise<ProviderPayment | null> {
    if (typeof ref !== 'string' || !/^oc_[0-9a-f]{24}$/.test(ref)) return null;
    const r = (await this.cfg.query(
      `SELECT o.status, o.method, o.from_address, d.amount_minor, d.currency FROM onchain_payments o JOIN deposits d ON d.id = o.deposit_id WHERE o.ref = $1`, [ref]))[0];
    if (!r) return null;
    const m = this.byMethod.get(String(r.method));
    const status = r.status === 'succeeded' ? 'succeeded' : r.status === 'failed' || r.status === 'expired' ? 'failed' : 'pending';
    const from = r.from_address ? String(r.from_address) : null;
    return {
      ref, status, amountMinor: BigInt(String(r.amount_minor)), currency: String(r.currency),
      route: from && m ? `${m.token.symbol} ${m.network.family} ${from.slice(0, 6)}…${from.slice(-4)}` : null,
      // Stable id of the paying wallet (keyed hash; the address itself stays in onchain_payments only).
      payerFingerprint: from ? createHmac('sha256', this.cfg.secret).update(`wallet:${from}`).digest('hex') : null,
    };
  }

  /** Cancelling closes the checkout only if no transfer was claimed for it (one wins if both happen at once). */
  async cancelPayment(ref: string): Promise<boolean> {
    const rows = await this.cfg.query(`UPDATE onchain_payments SET status = 'expired', failure_reason = 'Cancelled by client' WHERE ref = $1 AND status = 'pending' RETURNING ref`, [ref]);
    return rows.length === 1;
  }

  async createPayout(): Promise<{ providerRef: string }> {
    throw new Error('crypto wallets are deposit only: payouts are made by staff');
  }
  async getPayout(): Promise<null> { return null; }
  /** No webhooks: the chain itself is the source of truth. */
  verifyWebhook(): WebhookEvent | null { return null; }
}

let rpcSingleton: RpcCall | null = null;
const defaultRpc = () => (rpcSingleton ??= httpRpc());

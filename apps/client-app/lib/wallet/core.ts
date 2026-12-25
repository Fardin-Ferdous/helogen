/**
 * MetaMask wallet core (Phase 3 of the MetaMask work, 2026-12-08). Plain TypeScript, no React, and only the pure
 * keccak module as an import, so it runs in the browser and in unit tests.
 *
 * Everything here talks to the wallet through the official EIP-1193 provider that the MetaMask extension injects.
 * Helogen never sees, asks for or stores a private key, seed phrase or password: every transaction is built here
 * and then signed and sent by MetaMask after the customer confirms it in the MetaMask window.
 */

/* ---------------- Provider types ---------------- */
export interface Eip1193 {
  request(a: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
  removeListener?(event: string, fn: (...a: unknown[]) => void): void;
  isMetaMask?: boolean;
}
export interface WalletToken { symbol: string; contract: string; decimals: number }
export interface WalletChain {
  chainId: number; name: string; rpcUrl: string; explorerTxUrl: string | null; testnet: boolean;
  native: { name: string; symbol: string; decimals: number };
  tokens: readonly WalletToken[];
}

/* ---------------- Finding MetaMask ---------------- */
interface Announce { info?: { rdns?: unknown; name?: unknown }; provider?: unknown }
const METAMASK_RDNS = new Set(['io.metamask', 'io.metamask.flask']);
const isProvider = (p: unknown): p is Eip1193 => !!p && typeof (p as Eip1193).request === 'function';

/**
 * Finds the MetaMask extension. EIP-6963 first (each installed wallet announces itself, so another wallet cannot
 * take MetaMask's place); the older window.ethereum only when no wallet announces and it says it is MetaMask.
 */
export function findMetaMask(win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'dispatchEvent'> & { ethereum?: unknown }, waitMs = 400): Promise<{ provider: Eip1193; via: 'eip6963' | 'injected' } | null> {
  return new Promise((resolve) => {
    let anyAnnounced = false;
    let done = false;
    const finish = (v: { provider: Eip1193; via: 'eip6963' | 'injected' } | null) => {
      if (done) return;
      done = true;
      win.removeEventListener('eip6963:announceProvider', onAnnounce as EventListener);
      resolve(v);
    };
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<Announce>).detail;
      anyAnnounced = true;
      if (d && typeof d.info?.rdns === 'string' && METAMASK_RDNS.has(d.info.rdns) && isProvider(d.provider)) finish({ provider: d.provider, via: 'eip6963' });
    };
    win.addEventListener('eip6963:announceProvider', onAnnounce as EventListener);
    win.dispatchEvent(new Event('eip6963:requestProvider'));
    setTimeout(() => {
      const injected = win.ethereum;
      if (!anyAnnounced && isProvider(injected) && injected.isMetaMask === true) finish({ provider: injected, via: 'injected' });
      else finish(null);
    }, waitMs);
  });
}

/* ---------------- Errors ---------------- */
export type WalletErr = 'rejected' | 'pending_request' | 'unauthorized' | 'unknown_chain' | 'disconnected' | 'bad_address' | 'bad_amount' | 'same_as_token' | 'too_much' | 'wrong_chain' | 'no_account' | 'failed';

/** The EIP-1193 / JSON-RPC error code, also when MetaMask wraps it (data.originalError). */
export function errorCode(e: unknown): number | null {
  const o = e as { code?: unknown; data?: { originalError?: { code?: unknown } } } | null;
  if (o && typeof o.code === 'number') {
    if (o.code === -32603 && typeof o.data?.originalError?.code === 'number') return o.data.originalError.code;
    return o.code;
  }
  return null;
}
export function errorKind(e: unknown): WalletErr {
  if (e instanceof WalletError) return e.kind;
  switch (errorCode(e)) {
    case 4001: return 'rejected';
    case -32002: return 'pending_request';
    case 4100: return 'unauthorized';
    case 4902: return 'unknown_chain';
    case 4900: case 4901: return 'disconnected';
    default: return 'failed';
  }
}
/**
 * Errors worth a message on screen. The customer closing MetaMask (rejected) or a request still open in MetaMask
 * (pending_request) just cancels the action: the page goes back to how it was, with no message.
 */
export function quietError(kind: WalletErr): WalletErr | null {
  return kind === 'rejected' || kind === 'pending_request' ? null : kind;
}
export class WalletError extends Error {
  constructor(readonly kind: WalletErr) { super(kind); }
}

/* ---------------- Hex, addresses and amounts ---------------- */
const HEX_HASH = /^0x[0-9a-fA-F]{64}$/;
export const isTxHash = (s: unknown): s is string => typeof s === 'string' && HEX_HASH.test(s);
export const toHexChain = (id: number) => `0x${id.toString(16)}`;
export function hexToBig(h: unknown): bigint | null {
  return typeof h === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(h) ? BigInt(h) : null;
}
export function chainIdOf(h: unknown): number | null {
  const n = hexToBig(h);
  return n !== null && n > 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

import { keccak256Hex, checksumAddress, isAddress } from '@helogen/money/keccak';
export { keccak256Hex, checksumAddress, isAddress };

/** Exact decimal text → smallest units (no floating point). null when not a clean positive amount. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const s = text.trim();
  const m = /^(\d{1,30})(?:\.(\d{1,36}))?$/.exec(s) ?? /^()\.(\d{1,36})$/.exec(s);
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > decimals) return null;
  const units = BigInt((m[1] || '0') + frac.padEnd(decimals, '0'));
  return units > 0n ? units : null;
}
/** Smallest units → short decimal text (at most maxFrac digits after the point, rounded down, trailing zeros cut). */
export function formatUnits(units: bigint, decimals: number, maxFrac = 6): string {
  const neg = units < 0n;
  const s = (neg ? -units : units).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals) || '0';
  const frac = s.slice(s.length - decimals).slice(0, maxFrac).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

const word = (n: bigint) => n.toString(16).padStart(64, '0');
/** ERC-20 transfer(address,uint256) call data. */
export const erc20Transfer = (to: string, amount: bigint) => `0xa9059cbb${word(BigInt(to))}${word(amount)}`;
/** ERC-20 balanceOf(address) call data. */
export const erc20BalanceOf = (owner: string) => `0x70a08231${word(BigInt(owner))}`;

/* ---------------- Wallet calls ---------------- */
function firstAccount(v: unknown): string | null {
  return Array.isArray(v) && isAddress(v[0]) ? String(v[0]).toLowerCase() : null;
}
/** Accounts already shared with this site, without opening MetaMask. */
export async function silentAccount(p: Eip1193): Promise<string | null> {
  return firstAccount(await p.request({ method: 'eth_accounts' }));
}
/** Opens MetaMask to ask the customer to connect. */
export async function connect(p: Eip1193): Promise<{ account: string; chainId: number | null }> {
  const account = firstAccount(await p.request({ method: 'eth_requestAccounts' }));
  if (!account) throw new WalletError('no_account');
  return { account, chainId: chainIdOf(await p.request({ method: 'eth_chainId' })) };
}
/** Window event the top-bar MetaMask button sends when the wallet page is already open: show MetaMask again. */
export const METAMASK_OPEN_EVENT = 'helogen:metamask-open';

/** Opens MetaMask's account picker for this site (already connected): MetaMask shows itself. Returns the account. */
export async function showAccounts(p: Eip1193): Promise<string | null> {
  await p.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
  return silentAccount(p);
}
/** Takes back this site's access in MetaMask (wallet_revokePermissions). Old MetaMask versions: the app forgets only. */
export async function disconnect(p: Eip1193): Promise<void> {
  try { await p.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); } catch { /* app state is cleared anyway */ }
}
export async function currentChain(p: Eip1193): Promise<number | null> {
  return chainIdOf(await p.request({ method: 'eth_chainId' }));
}
const explorerBase = (c: WalletChain) => (c.explorerTxUrl ? c.explorerTxUrl.replace(/\/tx\/?$/, '') : null);
/** Explorer page for an address (full history kept by the network's explorer), or null. */
export const explorerAddressUrl = (c: WalletChain, address: string) => { const b = explorerBase(c); return b ? `${b}/address/${address}` : null; };
export const explorerTxUrl = (c: WalletChain, hash: string) => (c.explorerTxUrl ? `${c.explorerTxUrl}${hash}` : null);

/** Switches MetaMask to the network; when MetaMask does not know it (4902), offers to add it and switches again. */
export async function switchOrAddChain(p: Eip1193, c: WalletChain): Promise<void> {
  const chainId = toHexChain(c.chainId);
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    return;
  } catch (e) {
    if (errorCode(e) !== 4902) throw e;
  }
  const base = explorerBase(c);
  await p.request({ method: 'wallet_addEthereumChain', params: [{
    chainId, chainName: c.name, rpcUrls: [c.rpcUrl], nativeCurrency: c.native, ...(base ? { blockExplorerUrls: [base] } : {}),
  }] });
  await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
}

export interface Balance { symbol: string; decimals: number; units: bigint | null; contract: string | null }
/** Live balances on the network MetaMask is on now: the native coin and each supported token. Failed reads are null. */
export async function readBalances(p: Eip1193, account: string, c: WalletChain): Promise<Balance[]> {
  const native = p.request({ method: 'eth_getBalance', params: [account, 'latest'] }).then(hexToBig, () => null);
  const tokens = c.tokens.map((t) => p.request({ method: 'eth_call', params: [{ to: t.contract, data: erc20BalanceOf(account) }, 'latest'] })
    .then((r) => (typeof r === 'string' && /^0x[0-9a-fA-F]{64}$/.test(r) ? BigInt(r) : null), () => null));
  const [n, ...ts] = await Promise.all([native, ...tokens]);
  return [
    { symbol: c.native.symbol, decimals: c.native.decimals, units: n ?? null, contract: null },
    ...c.tokens.map((t, i) => ({ symbol: t.symbol, decimals: t.decimals, units: ts[i] ?? null, contract: t.contract })),
  ];
}

export interface SendRequest { account: string; walletChainId: number | null; chain: WalletChain; asset: string | null; to: string; amount: string; balance: bigint | null }
export interface PreparedTx { tx: { from: string; to: string; value?: string; data?: string }; units: bigint; decimals: number; symbol: string }
/**
 * Checks a send and builds the transaction. asset null = the native coin, else a token contract from the chain's
 * list (any other contract is refused). The customer still confirms it in MetaMask.
 */
export function prepareSend(r: SendRequest): PreparedTx {
  if (!isAddress(r.account)) throw new WalletError('no_account');
  if (r.walletChainId !== r.chain.chainId) throw new WalletError('wrong_chain');
  const to = r.to.trim();
  if (!isAddress(to)) throw new WalletError('bad_address');
  const token = r.asset === null ? null : r.chain.tokens.find((t) => t.contract.toLowerCase() === r.asset!.toLowerCase());
  if (r.asset !== null && !token) throw new WalletError('bad_amount');
  const decimals = token ? token.decimals : r.chain.native.decimals;
  if (token && to.toLowerCase() === token.contract.toLowerCase()) throw new WalletError('same_as_token');
  const units = parseUnits(r.amount, decimals);
  if (units === null || units >= 1n << 256n) throw new WalletError('bad_amount');
  if (r.balance !== null && units > r.balance) throw new WalletError('too_much');
  const tx = token
    ? { from: r.account, to: token.contract, data: erc20Transfer(to, units), value: '0x0' }
    : { from: r.account, to: to.toLowerCase(), value: `0x${units.toString(16)}` };
  return { tx, units, decimals, symbol: token ? token.symbol : r.chain.native.symbol };
}

/** Estimated network fee in native units (gas × gas price), or null when the node cannot estimate it. */
export async function estimateFee(p: Eip1193, tx: PreparedTx['tx']): Promise<bigint | null> {
  try {
    const [gas, price] = await Promise.all([p.request({ method: 'eth_estimateGas', params: [tx] }), p.request({ method: 'eth_gasPrice' })]);
    const g = hexToBig(gas); const pr = hexToBig(price);
    return g !== null && pr !== null ? g * pr : null;
  } catch { return null; }
}

/** Sends through MetaMask (the customer confirms there). Returns the transaction hash. */
export async function sendPrepared(p: Eip1193, prepared: PreparedTx): Promise<string> {
  const hash = await p.request({ method: 'eth_sendTransaction', params: [prepared.tx] });
  if (!isTxHash(hash)) throw new WalletError('failed');
  return hash.toLowerCase();
}

export type TxState = { status: 'pending' } | { status: 'success' | 'failed'; block: bigint; confirmations: number };
/** Where a transaction stands on the network MetaMask is on. */
export async function txState(p: Eip1193, hash: string): Promise<TxState> {
  if (!isTxHash(hash)) throw new WalletError('failed');
  const r = (await p.request({ method: 'eth_getTransactionReceipt', params: [hash] })) as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return { status: 'pending' };
  const block = hexToBig(r.blockNumber);
  if (block === null) return { status: 'pending' };
  const head = hexToBig(await p.request({ method: 'eth_blockNumber' }));
  const confirmations = head !== null && head >= block ? Number(head - block + 1n) : 1;
  return { status: r.status === '0x1' ? 'success' : 'failed', block, confirmations };
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  keccak256Hex, checksumAddress, isAddress, parseUnits, formatUnits, erc20Transfer, erc20BalanceOf, errorKind, errorCode,
  prepareSend, quietError, switchOrAddChain, readBalances, txState, connect, silentAccount, findMetaMask, sendPrepared, WalletError,
  type Eip1193, type WalletChain, type SendRequest,
} from '../lib/wallet/core.ts';
import { WALLET_NETWORKS } from '../lib/wallet/mainnets.ts';
import { MAINNET_CONFIG } from '@helogen/money';

const chain: WalletChain = {
  chainId: 11155111, name: 'Ethereum Sepolia', rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com', explorerTxUrl: 'https://sepolia.etherscan.io/tx/', testnet: true,
  native: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  tokens: [{ symbol: 'USDC', contract: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', decimals: 6 }],
};
const ME = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const YOU = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';

/** A fake MetaMask: answers by method name and records every call. */
function fake(answers: Record<string, unknown | ((params: unknown) => unknown)>) {
  const calls: { method: string; params?: unknown }[] = [];
  const p: Eip1193 = {
    async request({ method, params }) {
      calls.push({ method, params });
      const a = answers[method];
      if (a === undefined) throw Object.assign(new Error('unsupported'), { code: -32601 });
      const v = typeof a === 'function' ? (a as (x: unknown) => unknown)(params) : a;
      if (v instanceof Error) throw v;
      return v;
    },
  };
  return { p, calls };
}
const rpcErr = (code: number) => Object.assign(new Error(`e${code}`), { code });

test('keccak-256 matches the known empty-input and "abc" hashes', () => {
  assert.equal(keccak256Hex(new Uint8Array()), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(keccak256Hex(new TextEncoder().encode('abc')), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  // longer than one 136-byte block
  assert.equal(keccak256Hex(new Uint8Array(200)).length, 64);
});

test('EIP-55 checksums from the standard', () => {
  for (const a of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb']) {
    assert.equal(checksumAddress(a.toLowerCase()), a);
    assert.equal(isAddress(a), true);
  }
});

test('abuse: bad, zero and mistyped addresses are refused', () => {
  assert.equal(isAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), false); // one letter case changed: checksum fails
  assert.equal(isAddress('0x0000000000000000000000000000000000000000'), false);
  assert.equal(isAddress('0x123'), false);
  assert.equal(isAddress('5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), false);
  assert.equal(isAddress(`${ME}00`), false);
  assert.equal(isAddress(' 0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), false);
  assert.equal(isAddress(null), false);
  assert.equal(isAddress(ME), true); // all lowercase has no checksum
});

test('amounts are exact: no floats, no extra decimals, no zero or negative', () => {
  assert.equal(parseUnits('1.5', 6), 1_500_000n);
  assert.equal(parseUnits('0.000001', 6), 1n);
  assert.equal(parseUnits('.5', 6), 500_000n);
  assert.equal(parseUnits('0.1', 18), 100_000_000_000_000_000n);
  assert.equal(parseUnits('0.0000001', 6), null);
  assert.equal(parseUnits('0', 6), null);
  assert.equal(parseUnits('-1', 6), null);
  assert.equal(parseUnits('1e3', 6), null);
  assert.equal(parseUnits('1,000', 6), null);
  assert.equal(parseUnits('0x10', 6), null);
  assert.equal(parseUnits('', 6), null);
  assert.equal(parseUnits('9'.repeat(31), 6), null);
  assert.equal(formatUnits(1_234_567_890_000_000_000n, 18), '1.234567');
  assert.equal(formatUnits(1_234_567_890_000_000_000n, 18, 8), '1.23456789');
  assert.equal(formatUnits(0n, 6), '0');
  assert.equal(formatUnits(10_000_000n, 6), '10');
});

test('ERC-20 call data is the standard layout', () => {
  assert.equal(erc20Transfer(ME, 1n), `0xa9059cbb${'0'.repeat(24)}${ME.slice(2)}${'0'.repeat(63)}1`);
  assert.equal(erc20BalanceOf(ME), `0x70a08231${'0'.repeat(24)}${ME.slice(2)}`);
});

test('wallet error codes, also when MetaMask wraps them', () => {
  assert.equal(errorKind(rpcErr(4001)), 'rejected');
  assert.equal(errorKind(rpcErr(-32002)), 'pending_request');
  assert.equal(errorKind(rpcErr(4100)), 'unauthorized');
  assert.equal(errorKind(rpcErr(4900)), 'disconnected');
  assert.equal(errorCode({ code: -32603, data: { originalError: { code: 4902 } } }), 4902);
  assert.equal(errorKind(new Error('x')), 'failed');
  assert.equal(errorKind(new WalletError('too_much')), 'too_much');
});

test('connect returns the account and network; an empty answer is refused', async () => {
  const { p } = fake({ eth_requestAccounts: [YOU], eth_chainId: '0xaa36a7' });
  assert.deepEqual(await connect(p), { account: YOU.toLowerCase(), chainId: 11155111 });
  const bad = fake({ eth_requestAccounts: [], eth_chainId: '0x1' });
  await assert.rejects(connect(bad.p), (e) => errorKind(e) === 'no_account');
  const junk = fake({ eth_accounts: ['not-an-address'] });
  assert.equal(await silentAccount(junk.p), null);
  const rejected = fake({ eth_requestAccounts: rpcErr(4001) });
  await assert.rejects(connect(rejected.p), (e) => errorKind(e) === 'rejected');
});

test('switching to a network MetaMask does not know adds it, then switches', async () => {
  let known = false;
  const { p, calls } = fake({
    wallet_switchEthereumChain: () => (known ? null : Object.assign(new Error('x'), { code: -32603, data: { originalError: { code: 4902 } } })),
    wallet_addEthereumChain: () => { known = true; return null; },
  });
  await switchOrAddChain(p, chain);
  assert.deepEqual(calls.map((c) => c.method), ['wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_switchEthereumChain']);
  const added = (calls[1]!.params as Record<string, unknown>[])[0]!;
  assert.equal(added.chainId, '0xaa36a7');
  assert.deepEqual(added.rpcUrls, [chain.rpcUrl]);
  assert.deepEqual(added.blockExplorerUrls, ['https://sepolia.etherscan.io']);
  // A refusal is passed on, nothing is added.
  const no = fake({ wallet_switchEthereumChain: rpcErr(4001), wallet_addEthereumChain: null });
  await assert.rejects(switchOrAddChain(no.p, chain), (e) => errorKind(e) === 'rejected');
  assert.deepEqual(no.calls.map((c) => c.method), ['wallet_switchEthereumChain']);
});

test('balances: native and token read live; a failed or junk read is null, not zero', async () => {
  const { p } = fake({ eth_getBalance: '0xde0b6b3a7640000', eth_call: `0x${(2_500_000n).toString(16).padStart(64, '0')}` });
  const b = await readBalances(p, ME, chain);
  assert.equal(b[0]!.units, 10n ** 18n);
  assert.equal(b[1]!.units, 2_500_000n);
  const broken = fake({ eth_getBalance: rpcErr(-32000), eth_call: '0x' });
  const nb = await readBalances(broken.p, ME, chain);
  assert.equal(nb[0]!.units, null);
  assert.equal(nb[1]!.units, null);
});

test('send: builds native and token transfers', () => {
  const n = prepareSend({ account: ME, walletChainId: chain.chainId, chain, asset: null, to: YOU, amount: '0.01', balance: 10n ** 18n });
  assert.deepEqual(n.tx, { from: ME, to: YOU.toLowerCase(), value: '0x2386f26fc10000' });
  const t = prepareSend({ account: ME, walletChainId: chain.chainId, chain, asset: chain.tokens[0]!.contract, to: YOU, amount: '2', balance: 5_000_000n });
  assert.equal(t.tx.to, chain.tokens[0]!.contract);
  assert.equal(t.tx.data, erc20Transfer(YOU, 2_000_000n));
  assert.equal(t.symbol, 'USDC');
});

test('abuse: send refuses wrong network, unknown token, bad address, token-contract recipient, too much, bad amounts', () => {
  const base: SendRequest = { account: ME, walletChainId: chain.chainId, chain, asset: null, to: YOU, amount: '1', balance: 10n ** 18n };
  const kind = (o: Partial<SendRequest>) => { try { prepareSend({ ...base, ...o }); return 'ok'; } catch (e) { return errorKind(e); } };
  assert.equal(kind({ walletChainId: 1 }), 'wrong_chain');
  assert.equal(kind({ walletChainId: null }), 'wrong_chain');
  assert.equal(kind({ asset: '0x000000000000000000000000000000000000dead' }), 'bad_amount');
  assert.equal(kind({ to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD' }), 'bad_address');
  assert.equal(kind({ to: '0x0000000000000000000000000000000000000000' }), 'bad_address');
  assert.equal(kind({ asset: chain.tokens[0]!.contract, to: chain.tokens[0]!.contract, balance: 10n ** 9n }), 'same_as_token');
  assert.equal(kind({ amount: '2' }), 'too_much');
  assert.equal(kind({ amount: '0' }), 'bad_amount');
  assert.equal(kind({ amount: '1.1234567', asset: chain.tokens[0]!.contract, balance: 10n ** 9n }), 'bad_amount');
  assert.equal(kind({ amount: 'NaN' }), 'bad_amount');
  assert.equal(kind({ account: 'nope' }), 'no_account');
  assert.equal(kind({ balance: null }), 'ok'); // balance unknown: MetaMask still checks before signing
});

test('sending returns the hash only when MetaMask gives a real one', async () => {
  const prepared = prepareSend({ account: ME, walletChainId: chain.chainId, chain, asset: null, to: YOU, amount: '0.01', balance: null });
  const h = `0x${'ab'.repeat(32)}`;
  assert.equal(await sendPrepared(fake({ eth_sendTransaction: h }).p, prepared), h);
  await assert.rejects(sendPrepared(fake({ eth_sendTransaction: 'ok' }).p, prepared), (e) => errorKind(e) === 'failed');
  await assert.rejects(sendPrepared(fake({ eth_sendTransaction: rpcErr(4001) }).p, prepared), (e) => errorKind(e) === 'rejected');
});

test('transaction status: pending, success with confirmations, failed', async () => {
  const h = `0x${'cd'.repeat(32)}`;
  assert.deepEqual(await txState(fake({ eth_getTransactionReceipt: null }).p, h), { status: 'pending' });
  assert.deepEqual(await txState(fake({ eth_getTransactionReceipt: { blockNumber: '0x10', status: '0x1' }, eth_blockNumber: '0x12' }).p, h), { status: 'success', block: 16n, confirmations: 3 });
  assert.equal((await txState(fake({ eth_getTransactionReceipt: { blockNumber: '0x10', status: '0x0' }, eth_blockNumber: '0x10' }).p, h)).status, 'failed');
  await assert.rejects(txState(fake({}).p, 'nope'));
});

test('MetaMask is found by EIP-6963 even when another wallet holds window.ethereum', async () => {
  const mm: Eip1193 = { request: async () => null };
  const other: Eip1193 = { request: async () => null, isMetaMask: true }; // pretends to be MetaMask
  const t = new EventTarget() as EventTarget & { ethereum?: unknown };
  t.ethereum = other;
  t.addEventListener('eip6963:requestProvider', () => {
    t.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'com.other.wallet' }, provider: other } }));
    t.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'io.metamask' }, provider: mm } }));
  });
  const found = await findMetaMask(t as never, 50);
  assert.equal(found?.provider, mm);
  assert.equal(found?.via, 'eip6963');
});

test('a non-MetaMask wallet that announces itself is not used; none at all is null', async () => {
  const other: Eip1193 = { request: async () => null, isMetaMask: true };
  const t = new EventTarget() as EventTarget & { ethereum?: unknown };
  t.ethereum = other;
  t.addEventListener('eip6963:requestProvider', () => {
    t.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'com.other.wallet' }, provider: other } }));
  });
  assert.equal(await findMetaMask(t as never, 30), null);
  const empty = new EventTarget();
  assert.equal(await findMetaMask(empty as never, 30), null);
  // Older MetaMask without EIP-6963: window.ethereum that says it is MetaMask.
  const old = new EventTarget() as EventTarget & { ethereum?: unknown };
  old.ethereum = { request: async () => null, isMetaMask: true };
  assert.equal((await findMetaMask(old as never, 30))?.via, 'injected');
});

test('closing MetaMask or a request already open in MetaMask cancels quietly; real problems still show', () => {
  assert.equal(quietError(errorKind(rpcErr(4001))), null);
  assert.equal(quietError(errorKind(rpcErr(-32002))), null);
  assert.equal(quietError(errorKind({ code: -32603, data: { originalError: { code: 4001 } } })), null);
  assert.equal(quietError('disconnected'), 'disconnected');
  assert.equal(quietError('bad_address'), 'bad_address');
  assert.equal(quietError('failed'), 'failed');
});
test('real networks list: known chain ids, checksummable token contracts, https only, no duplicates', () => {
  assert.deepEqual(WALLET_NETWORKS.map((n) => n.chainId), [1, 56, 137, 42161, 8453, 10]);
  const seen = new Set<string>();
  for (const n of WALLET_NETWORKS) {
    assert.equal(n.testnet, false);
    assert.match(n.rpcUrl, /^https:\/\/[a-z0-9.-]+(\/[a-z0-9/._-]*)?$/i);
    assert.doesNotMatch(n.rpcUrl, /infura|alchemy|\/v3\//i); // never a URL with a provider key
    assert.match(n.explorerTxUrl ?? '', /^https:\/\/[a-z0-9.-]+\/tx\/$/);
    assert.equal(n.native.decimals, 18);
    for (const t of n.tokens) {
      assert.equal(isAddress(t.contract), true, `${n.name} ${t.symbol}`);
      assert.equal(t.contract, t.contract.toLowerCase());
      assert.ok(t.symbol === 'USDT' || t.symbol === 'USDC');
      assert.equal(t.decimals, n.chainId === 56 ? 18 : 6); // BNB Chain stablecoins use 18 decimals (checked on chain)
      assert.equal(seen.has(`${n.chainId}:${t.contract}`), false);
      seen.add(`${n.chainId}:${t.contract}`);
    }
  }
});
test('one asset list: the wallet page and the deposit checker name the same chains, RPCs, contracts and decimals', () => {
  // The wallet page sends to these contracts and the deposit checker credits from them: if they ever drift apart a
  // customer could send a token the checker never credits. A token is identified by chain id + contract, never by ticker.
  const wallet = WALLET_NETWORKS.flatMap((n) => n.tokens.map((t) => `${n.chainId}|${n.rpcUrl}|${n.explorerTxUrl}|${t.symbol}|${t.contract}|${t.decimals}`)).sort();
  const deposits = MAINNET_CONFIG.tokens.map((t) => {
    const n = MAINNET_CONFIG.networks.find((x) => x.key === t.network)!;
    return `${n.chainId}|${n.rpcUrl}|${n.explorerTxUrl}|${t.symbol}|${t.contract}|${t.decimals}`;
  }).sort();
  assert.deepEqual(wallet, deposits);
  assert.deepEqual(WALLET_NETWORKS.map((n) => n.chainId).sort(), MAINNET_CONFIG.networks.map((n) => n.chainId).sort());
});

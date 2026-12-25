/**
 * Networks for the MetaMask wallet (server side).
 *
 * The wallet page offers the real networks below (owner's decision, 2026-12-08: a real system, no test networks).
 * Every chain id, RPC and token contract here was checked on the chain itself on 2026-12-08 (eth_chainId, and each
 * token's symbol() and decimals()). Only these contracts can be sent from the page: a typo here could lose money,
 * so change them only after the same check.
 *
 * The browser gets PUBLIC RPC addresses only (MetaMask's "add network"), never a configured rpcUrl, which may carry
 * a provider API key (Infura, Alchemy).
 */
import type { WalletChain } from './core';
import { WALLET_NETWORKS } from './mainnets';

export { WALLET_NETWORKS };

/** The networks the wallet page offers. */
export function walletChains(): WalletChain[] {
  return [...WALLET_NETWORKS];
}

/** Network data for "add network" on the deposit checkout (real networks only), or null when it is not one of ours. */
export function walletChain(chainId: number): WalletChain | null {
  return WALLET_NETWORKS.find((c) => c.chainId === chainId) ?? null;
}

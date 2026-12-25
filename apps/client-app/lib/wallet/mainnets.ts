/**
 * Real networks for the MetaMask wallet page (owner's decision, 2026-12-08: a real system, no test networks).
 * Every chain id, RPC and token contract here was checked on the chain itself on 2026-12-08 (eth_chainId, and each
 * token's symbol() and decimals()). Only these contracts can be sent from the page: a typo here could lose money,
 * so change them only after the same check (test/wallet-core.test.ts checks the format).
 */
import type { WalletChain } from './core';

const ETH = { name: 'Ether', symbol: 'ETH', decimals: 18 } as const;

export const WALLET_NETWORKS: readonly WalletChain[] = [
  { chainId: 1, name: 'Ethereum', rpcUrl: 'https://ethereum-rpc.publicnode.com', explorerTxUrl: 'https://etherscan.io/tx/', testnet: false, native: ETH,
    tokens: [{ symbol: 'USDT', contract: '0xdac17f958d2ee523a2206206994597c13d831ec7', decimals: 6 }, { symbol: 'USDC', contract: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6 }] },
  { chainId: 56, name: 'BNB Smart Chain', rpcUrl: 'https://bsc-dataseed.bnbchain.org', explorerTxUrl: 'https://bscscan.com/tx/', testnet: false, native: { name: 'BNB', symbol: 'BNB', decimals: 18 },
    tokens: [{ symbol: 'USDT', contract: '0x55d398326f99059ff775485246999027b3197955', decimals: 18 }, { symbol: 'USDC', contract: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18 }] },
  { chainId: 137, name: 'Polygon', rpcUrl: 'https://polygon-bor-rpc.publicnode.com', explorerTxUrl: 'https://polygonscan.com/tx/', testnet: false, native: { name: 'POL', symbol: 'POL', decimals: 18 },
    tokens: [{ symbol: 'USDT', contract: '0xc2132d05d31c914a87c6611c10748aeb04b58e8f', decimals: 6 }, { symbol: 'USDC', contract: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6 }] },
  { chainId: 42161, name: 'Arbitrum One', rpcUrl: 'https://arb1.arbitrum.io/rpc', explorerTxUrl: 'https://arbiscan.io/tx/', testnet: false, native: ETH,
    tokens: [{ symbol: 'USDT', contract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', decimals: 6 }, { symbol: 'USDC', contract: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6 }] },
  { chainId: 8453, name: 'Base', rpcUrl: 'https://mainnet.base.org', explorerTxUrl: 'https://basescan.org/tx/', testnet: false, native: ETH,
    tokens: [{ symbol: 'USDC', contract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 }] },
  { chainId: 10, name: 'OP Mainnet', rpcUrl: 'https://mainnet.optimism.io', explorerTxUrl: 'https://optimistic.etherscan.io/tx/', testnet: false, native: ETH,
    tokens: [{ symbol: 'USDT', contract: '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58', decimals: 6 }, { symbol: 'USDC', contract: '0x0b2c639c533813f4aa9d7837caf62653d097ff85', decimals: 6 }] },
];

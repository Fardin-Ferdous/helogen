// The deposit methods the owner listed (2026-12-13, from his reference screenshots), each with processing time, fee
// and limits as he gave them. A card can be used only when a real, switched-on payment method matches it (MetaMask
// coins, a staff-added bKash or Nagad account, a payment provider); the others say "Coming soon". Nothing here moves
// money: the deposit still goes through the existing checked form and the money service. Pure and tested.

export type Brand = 'bkash' | 'nagad' | 'neteller' | 'skrill' | 'binancepay';
export interface CatalogEntry {
  id: string; name: string; time: string; feePct: string; minUsd: number; maxUsd: number;
  logo: { coin: string; network?: string } | { brand: Brand };
  /** Coin and network of a crypto method, or words in a method's name that mean it is this one. */
  match: { asset: string; network: string } | { words: string[] };
}
export interface LiveMethod { id: string; name: string; asset?: string | null; network?: string | null; min: string; max: string; time: string }

const crypto = (id: string, name: string, coin: string, network: string, aliases: string[], time = 'Instant - 15 minutes', max = 200_000): CatalogEntry =>
  ({ id, name, time, feePct: '0%', minUsd: 10, maxUsd: max, logo: { coin, network: aliases[0] }, match: { asset: coin, network } });

export const CATALOG: readonly CatalogEntry[] = [
  crypto('usdt_bep20', 'Tether (USDT BEP20)', 'USDT', 'BNB', ['BEP20']),
  { id: 'bkash', name: 'bKash', time: 'Instant - 1 hour', feePct: '0%', minUsd: 50, maxUsd: 300, logo: { brand: 'bkash' }, match: { words: ['bkash'] } },
  crypto('bnb', 'BNB (BNB)', 'BNB', 'BNB', ['BEP20']),
  { id: 'binancepay', name: 'BinancePay', time: 'Instant - 30 minutes', feePct: '0%', minUsd: 10, maxUsd: 100_000, logo: { brand: 'binancepay' }, match: { words: ['binance pay', 'binancepay'] } },
  crypto('btc', 'Bitcoin (BTC)', 'BTC', 'Bitcoin', ['BTC'], 'Instant - 1 hour'),
  crypto('eth', 'Ethereum (ETH)', 'ETH', 'Ethereum', ['ERC20']),
  { id: 'nagad', name: 'Nagad', time: 'Instant - 30 minutes', feePct: '0%', minUsd: 10, maxUsd: 200, logo: { brand: 'nagad' }, match: { words: ['nagad'] } },
  { id: 'neteller', name: 'Neteller', time: 'Instant - 30 minutes', feePct: '0%', minUsd: 50, maxUsd: 50_000, logo: { brand: 'neteller' }, match: { words: ['neteller'] } },
  { id: 'skrill', name: 'Skrill', time: 'Instant - 30 minutes', feePct: '0%', minUsd: 50, maxUsd: 100_000, logo: { brand: 'skrill' }, match: { words: ['skrill'] } },
  crypto('trx', 'TRON (TRX)', 'TRX', 'TRON', ['TRC20']),
  crypto('usdt_erc20', 'Tether (USDT ERC20)', 'USDT', 'Ethereum', ['ERC20']),
  crypto('usdt_trc20', 'Tether (USDT TRC20)', 'USDT', 'TRON', ['TRC20']),
  crypto('usdc_bep20', 'USD Coin (USDC BEP20)', 'USDC', 'BNB', ['BEP20']),
  crypto('usdc_erc20', 'USD Coin (USDC ERC20)', 'USDC', 'Ethereum', ['ERC20']),
];

/** Network names as the payment side writes them, in one form (BEP20 = BNB chain, ERC20 = Ethereum, TRC20 = TRON). */
function net(n: string | null | undefined): string {
  const x = (n ?? '').trim().toUpperCase();
  if (['BNB', 'BSC', 'BEP20', 'BNB SMART CHAIN', 'BNB CHAIN'].includes(x)) return 'BNB';
  if (['ETHEREUM', 'ERC20', 'ETH'].includes(x)) return 'ETHEREUM';
  if (['TRON', 'TRC20', 'TRX'].includes(x)) return 'TRON';
  if (['BITCOIN', 'BTC'].includes(x)) return 'BITCOIN';
  return x;
}

/** The first live method that is this card, or null. Crypto: same coin on the same network; others: a name word. */
export function liveFor(e: CatalogEntry, live: readonly LiveMethod[]): LiveMethod | null {
  for (const m of live) {
    if ('asset' in e.match) {
      if ((m.asset ?? '').toUpperCase() === e.match.asset && net(m.network) === net(e.match.network)) return m;
    } else {
      const name = m.name.toLowerCase();
      if (!m.asset && e.match.words.some((w) => name.includes(w))) return m;
    }
  }
  return null;
}

/** Whole dollars as "10" or "200,000". */
export const usd = (n: number) => n.toLocaleString('en-US');

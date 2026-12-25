// How every coin, network, currency, commodity and stock is shown on screen: one list for the whole system (owner's
// branding brief, 2026-12-12: no demo, placeholder or substitute logos). An asset gets a picture only when this list
// names a file in the bundled CC0 icon set (public/crypto) that shows that same asset. Everything else is shown as
// clean text (a currency sign, an element symbol, a ticker), and the list says why. Token contracts and chain ids are
// not repeated here: they live in @helogen/money (MAINNET_CONFIG), which the staff page joins with this list.
// Changing a mark is a code change with a source: never from the browser or the CMS.

export type MarkCategory = 'crypto' | 'stablecoin' | 'network' | 'currency' | 'commodity' | 'stock';
/**
 * logo: a picture from the bundled icon set that shows this asset (not the issuer's own file: see ICON_SET).
 * text: shown as text on purpose (currencies, metals, energy: these have no logo).
 * text-pending: shown as text until an official file is approved and added (stocks, networks without a file).
 */
export type MarkStatus = 'logo' | 'text' | 'text-pending';

export interface AssetMark {
  /** The code people see (BTC, EUR, XAU, AAPL) or the network family (Ethereum, Arbitrum). Upper case. */
  key: string;
  /** Other spellings of the same asset or network (TRC20, BEP20, WTI, UKO). Upper case. */
  aliases?: readonly string[];
  name: string;
  category: MarkCategory;
  /** File code in public/crypto, or null for a text mark. */
  logo: string | null;
  /** Text identity (shown when logo is null, and as the alt meaning everywhere). At most 4 characters. */
  text: string;
  status: MarkStatus;
  source: string;
  /** Day this entry was last checked, YYYY-MM-DD. */
  checked: string;
  note?: string;
}

export const ICON_SET = 'cryptocurrency-icons 0.18.1 (CC0 1.0, community set; bundled, never hotlinked)';
const CHECKED = '2026-12-13';
const SET = 'cryptocurrency-icons 0.18.1 (CC0). Matches the public logo; not the issuer\'s own file yet.';
const SIGN = 'Currency sign (Unicode). Currencies have no logo; flags are not used for pairs.';
const ELEMENT = 'Chemical element symbol. Commodities have no logo.';
const TICKER = 'Exchange ticker. Company logos are trademarks: add only the company\'s own file under its brand terms.';

const coin = (key: string, name: string, logo: string, category: MarkCategory = 'crypto', aliases?: string[]): AssetMark =>
  ({ key, name, category, logo, text: key.slice(0, 4), status: 'logo', source: SET, checked: CHECKED, ...(aliases ? { aliases } : {}) });
const text = (key: string, name: string, category: MarkCategory, mark: string, status: MarkStatus, source: string, note?: string, aliases?: string[]): AssetMark =>
  ({ key, name, category, logo: null, text: mark, status, source, checked: CHECKED, ...(note ? { note } : {}), ...(aliases ? { aliases } : {}) });

export const ASSET_MARKS: readonly AssetMark[] = [
  // Crypto coins (trading symbols, homepage market view, deposit methods).
  coin('BTC', 'Bitcoin', 'btc', 'crypto', ['XBT']),
  coin('ETH', 'Ethereum (Ether)', 'eth'),
  coin('BNB', 'BNB', 'bnb'),
  coin('SOL', 'Solana', 'sol'),
  coin('XRP', 'XRP', 'xrp'),
  coin('ADA', 'Cardano', 'ada'),
  coin('AVAX', 'Avalanche', 'avax'),
  coin('DOGE', 'Dogecoin', 'doge'),
  coin('LTC', 'Litecoin', 'ltc'),
  coin('TRX', 'TRON', 'trx'),
  coin('USDT', 'Tether USDt', 'usdt', 'stablecoin', ['USDT0']),
  coin('USDC', 'USD Coin', 'usdc', 'stablecoin'),
  text('POL', 'Polygon (POL, formerly MATIC)', 'crypto', 'POL', 'text-pending', 'Ticker. The icon set has only the MATIC-era file.',
    'The set\'s file predates the MATIC to POL change, so it is not shown. Add Polygon\'s own POL file when approved.', ['MATIC']),
  text('PAXG', 'PAX Gold (token)', 'crypto', 'PAXG', 'text-pending', 'Ticker.', 'A gold token, not gold itself: never used for XAU.'),

  // Networks (deposit and wallet pages). A network logo is shown only when the network's own mark is its coin's mark.
  { ...coin('ETHEREUM', 'Ethereum network', 'eth', 'network', ['ERC20', 'ETH']), note: 'Ethereum\'s network mark is the Ether mark.' },
  { ...coin('BNB CHAIN', 'BNB Smart Chain', 'bnb', 'network', ['BNB', 'BSC', 'BEP20', 'BNB SMART CHAIN']), note: 'BNB Chain uses the BNB mark.' },
  { ...coin('TRON', 'TRON network', 'trx', 'network', ['TRC20', 'TRX']), note: 'TRON uses the TRX mark.' },
  { ...coin('SOLANA', 'Solana network', 'sol', 'network', ['SOL', 'SPL']), note: 'Solana uses the SOL mark.' },
  { ...coin('BITCOIN', 'Bitcoin network', 'btc', 'network', ['BTC']), note: 'Bitcoin uses the BTC mark.' },
  { ...coin('LITECOIN', 'Litecoin network', 'ltc', 'network', ['LTC']), note: 'Litecoin uses the LTC mark.' },
  { ...coin('AVALANCHE', 'Avalanche C-Chain', 'avax', 'network', ['AVAX', 'AVAX C-CHAIN']), note: 'Avalanche uses the AVAX mark.' },
  text('POLYGON', 'Polygon PoS', 'network', 'POL', 'text-pending', 'Network token ticker.', 'No current Polygon file in the set.', ['MATIC', 'POLYGON POS']),
  text('ARBITRUM', 'Arbitrum One', 'network', 'ARB', 'text-pending', 'Network token ticker.', 'No Arbitrum file in the set. The Ether mark is not used as a stand-in.', ['ARBITRUM ONE']),
  text('OPTIMISM', 'OP Mainnet', 'network', 'OP', 'text-pending', 'Network token ticker.', 'No OP Mainnet file in the set. The Ether mark is not used as a stand-in.', ['OP', 'OP MAINNET']),
  text('BASE', 'Base', 'network', 'BA', 'text-pending', 'Network name.', 'No Base file in the set. The Ether mark is not used as a stand-in.'),

  // Currencies (forex pairs show the base currency's sign; the homepage shows both).
  text('EUR', 'Euro', 'currency', '€', 'text', SIGN),
  text('USD', 'US dollar', 'currency', '$', 'text', SIGN),
  text('GBP', 'British pound', 'currency', '£', 'text', SIGN),
  text('JPY', 'Japanese yen', 'currency', '¥', 'text', SIGN),
  text('CHF', 'Swiss franc', 'currency', 'Fr', 'text', SIGN),
  text('AUD', 'Australian dollar', 'currency', 'A$', 'text', SIGN),
  text('CAD', 'Canadian dollar', 'currency', 'C$', 'text', SIGN),
  text('NZD', 'New Zealand dollar', 'currency', 'NZ$', 'text', SIGN),

  // Commodities.
  text('XAU', 'Gold', 'commodity', 'Au', 'text', ELEMENT, 'Never the PAX Gold token logo.', ['GOLD']),
  text('XAG', 'Silver', 'commodity', 'Ag', 'text', ELEMENT, undefined, ['SILVER']),
  text('USOIL', 'WTI crude oil', 'commodity', 'WTI', 'text', 'Benchmark name (West Texas Intermediate).', undefined, ['WTI', 'WTIUSD']),
  text('UKOIL', 'Brent crude oil', 'commodity', 'BRN', 'text', 'Benchmark name (Brent).', undefined, ['UKO', 'UKOUSD', 'BRENT']),
  text('NATGAS', 'Natural gas', 'commodity', 'NG', 'text', 'Market code (natural gas).'),

  // Stocks (homepage market view only; not traded).
  text('AAPL', 'Apple Inc.', 'stock', 'AAPL', 'text-pending', TICKER),
  text('MSFT', 'Microsoft Corp.', 'stock', 'MSFT', 'text-pending', TICKER),
  text('NVDA', 'NVIDIA Corp.', 'stock', 'NVDA', 'text-pending', TICKER),
  text('TSLA', 'Tesla, Inc.', 'stock', 'TSLA', 'text-pending', TICKER),
  text('AMZN', 'Amazon.com, Inc.', 'stock', 'AMZN', 'text-pending', TICKER),
];

const clean = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 24);
const BY_KEY = new Map<string, AssetMark>();
for (const m of ASSET_MARKS) for (const k of [m.key, ...(m.aliases ?? [])]) {
  // Networks and coins can share a spelling (BTC, BNB, SOL): the coin wins for coins, see networkMark for networks.
  if (m.category !== 'network' && !BY_KEY.has(k)) BY_KEY.set(k, m);
}
const NET_BY_KEY = new Map<string, AssetMark>();
for (const m of ASSET_MARKS) if (m.category === 'network') for (const k of [m.key, ...(m.aliases ?? [])]) NET_BY_KEY.set(k, m);

/** The mark of a coin, currency, commodity or stock code ("btc", "XAU", "USOIL"), or null when the list has none. */
export function assetMark(code: string): AssetMark | null {
  const c = clean(code);
  return BY_KEY.get(c) ?? BY_KEY.get(c.replace(/[ -]/g, '')) ?? null;
}

/** The mark of a network ("TRC20", "BNB Chain", "Arbitrum"), or null when the list has none. */
export function networkMark(network: string): AssetMark | null {
  const n = clean(network);
  return NET_BY_KEY.get(n) ?? NET_BY_KEY.get(n.replace(/[ -]/g, '')) ?? null;
}

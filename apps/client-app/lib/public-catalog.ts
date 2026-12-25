// The home page market list and the checks on what a visitor may ask for (no server or database code: tested alone).
import { isTimeframe, type Session, type Timeframe } from '@helogen/market/timeframes';

/** SiftingIO's venue names (same as @helogen/market's SiftingVenue; repeated so this file stays free of client code). */
export type SiftingVenue = 'forex' | 'commodities' | 'stocks' | 'crypto';

export type MarketCat = 'forex' | 'crypto' | 'commodities' | 'stocks' | 'indices';
export const MARKET_CATS: readonly MarketCat[] = ['forex', 'crypto', 'commodities', 'stocks', 'indices'];
export interface Instrument {
  symbol: string; name: string; cat: MarketCat; src: 'sifting' | 'binance'; venue?: SiftingVenue; session: Session; digits: number;
  /** The Helogen symbol that trades this market (shown only while that symbol is switched on). */
  trade?: string;
}
const fx = (symbol: string, name: string, digits: number, trade?: string): Instrument => ({ symbol, name, cat: 'forex', src: 'sifting', venue: 'forex', session: 'fx', digits, trade });
const com = (symbol: string, name: string, digits: number, trade?: string): Instrument => ({ symbol, name, cat: 'commodities', src: 'sifting', venue: 'commodities', session: 'fx', digits, trade });
const coin = (symbol: string, name: string, digits: number, trade?: string): Instrument => ({ symbol, name, cat: 'crypto', src: 'binance', session: 'always', digits, trade });
const stock = (symbol: string, name: string): Instrument => ({ symbol, name, cat: 'stocks', src: 'sifting', venue: 'stocks', session: 'us_stocks', digits: 2 });

/** Every market shown on the home page (checked against SiftingIO's symbol list and Binance on 2026-12-12). */
export const INSTRUMENTS: readonly Instrument[] = [
  fx('EURUSD', 'Euro / US Dollar', 5, 'EURUSD'), fx('GBPUSD', 'British Pound / US Dollar', 5, 'GBPUSD'), fx('USDJPY', 'US Dollar / Japanese Yen', 3, 'USDJPY'),
  fx('USDCHF', 'US Dollar / Swiss Franc', 5), fx('AUDUSD', 'Australian Dollar / US Dollar', 5), fx('USDCAD', 'US Dollar / Canadian Dollar', 5),
  fx('NZDUSD', 'New Zealand Dollar / US Dollar', 5), fx('EURGBP', 'Euro / British Pound', 5), fx('EURJPY', 'Euro / Japanese Yen', 3), fx('GBPJPY', 'British Pound / Japanese Yen', 3),
  coin('BTCUSDT', 'Bitcoin / Tether', 2, 'BTCUSD'), coin('ETHUSDT', 'Ethereum / Tether', 2, 'ETHUSD'), coin('BNBUSDT', 'BNB / Tether', 2, 'BNBUSD'),
  coin('SOLUSDT', 'Solana / Tether', 2, 'SOLUSD'), coin('XRPUSDT', 'XRP / Tether', 4, 'XRPUSD'),
  com('XAUUSD', 'Gold', 2, 'XAUUSD'), com('XAGUSD', 'Silver', 3), com('WTIUSD', 'WTI crude oil', 2, 'USOIL'), com('UKOUSD', 'Brent crude oil', 2), com('NATGAS', 'Natural gas', 3),
  stock('AAPL', 'Apple Inc.'), stock('MSFT', 'Microsoft Corp.'), stock('NVDA', 'NVIDIA Corp.'), stock('TSLA', 'Tesla Inc.'), stock('AMZN', 'Amazon.com Inc.'),
];
export const BY_SYMBOL = new Map(INSTRUMENTS.map((i) => [i.symbol, i]));
/** The four symbols the stream starts with, so the first visitor sees live prices at once. */
export const SEED = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'];


export type ChartQuery = { ok: true; symbol: string; tf: Timeframe; since: number | null } | { ok: false; status: 400 | 404; error: string };

/**
 * Reads ?symbol=&tf=&since= for one chart. Only listed symbols and the nine frames pass (anything else: 404, so the
 * route cannot be used to probe the providers); `since` must be a plain bar time in ms (12 to 14 digits) or absent.
 */
export function parseChartQuery(p: URLSearchParams): ChartQuery {
  const symbol = p.get('symbol') ?? '', tf = p.get('tf') ?? '', sinceRaw = p.get('since');
  if (!/^[A-Z0-9]{3,12}$/.test(symbol) || !BY_SYMBOL.has(symbol) || !isTimeframe(tf)) return { ok: false, status: 404, error: 'not_found' };
  if (sinceRaw === null) return { ok: true, symbol, tf, since: null };
  if (!/^\d{12,14}$/.test(sinceRaw)) return { ok: false, status: 400, error: 'bad_since' };
  return { ok: true, symbol, tf, since: Number(sinceRaw) };
}

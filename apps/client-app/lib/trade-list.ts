// The Markets page as a trading list (owner, 2026-12-13, from his mobile "Trade" screens): tabs, search, a sort chip
// and one row per market with its day chart, price and daily change. Pure and tested; the page only renders.
// Daily change counts from the day's first saved price (00:00 UTC). When that price is not known (a market added
// later in the day, or no saved prices) the change shows "—": a change is never made up.
import { units } from './market-board';

export const TL_TABS = ['favorites', 'most', 'movers', 'majors', 'metals', 'crypto', 'energy'] as const;
export type TlTab = (typeof TL_TABS)[number];
export const isTlTab = (v: unknown): v is TlTab => typeof v === 'string' && (TL_TABS as readonly string[]).includes(v);

/** Sort for the tabs that let the trader choose (Majors, Metals, Crypto, Energy). */
export const TL_SORTS = ['default', 'change', 'name'] as const;
export type TlSort = (typeof TL_SORTS)[number];
export const nextSort = (s: TlSort): TlSort => TL_SORTS[(TL_SORTS.indexOf(s) + 1) % TL_SORTS.length]!;

/** The seven most traded currency pairs; only the ones Helogen lists are shown. */
export const MAJORS: readonly string[] = ['EURUSD', 'USDJPY', 'GBPUSD', 'USDCHF', 'AUDUSD', 'USDCAD', 'NZDUSD'];

const SYMBOL = /^[A-Z0-9.]{3,16}$/;
export const isSymbol = (v: unknown): v is string => typeof v === 'string' && SYMBOL.test(v);

export interface TlQuote { symbol: string; name: string; category?: string; bid: string; ask: string; stale?: boolean }
export interface DaySeries { digits: number; open: number | null; closes: number[] }

/** "BTC" for a crypto coin against the dollar, "EUR/USD" or "XAU/USD" for six-letter pairs, else the symbol. */
export function displaySymbol(symbol: string, category?: string): string {
  if (category === 'crypto' && /^[A-Z0-9]{2,10}USD$/.test(symbol)) return symbol.slice(0, -3);
  if ((category === 'forex' || category === 'metals') && /^[A-Z]{6}$/.test(symbol)) return `${symbol.slice(0, 3)}/${symbol.slice(3)}`;
  return symbol;
}

/** "Bitcoin / US Dollar" → "Bitcoin vs US Dollar". */
export const displayName = (name: string): string => name.replace(/\s+\/\s+/g, ' vs ');

/** A decimal price string as whole price points at `digits` decimals (the scale saved bars use), or null. */
export function toPoints(price: string, digits: number): number | null {
  const u = units(price);
  if (!u || !Number.isInteger(digits) || digits < 0 || digits > 8) return null;
  const v = u.scale <= digits ? u.v * 10n ** BigInt(digits - u.scale) : u.v / 10n ** BigInt(u.scale - digits);
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Change from the day open to the live price, in basis points (rounded toward zero); null when either is unknown. */
export function dayChangeBp(bid: string, day: DaySeries | undefined): number | null {
  if (!day || day.open === null || !(day.open > 0)) return null;
  const now = toPoints(bid, day.digits);
  if (now === null) return null;
  return Math.trunc(((now - day.open) * 10_000) / day.open);
}

/** The day chart: saved closes plus the live price as the newest point (when it is on the same scale). */
export function dayPoints(bid: string, day: DaySeries | undefined): number[] {
  if (!day) return [];
  const live = toPoints(bid, day.digits);
  return live === null ? [...day.closes] : [...day.closes, live];
}

export interface TlContext { favs: readonly string[]; popular: readonly string[]; day: Readonly<Record<string, DaySeries>>; search: string; sort: TlSort }

const byName = (a: TlQuote, b: TlQuote) => a.symbol.localeCompare(b.symbol);

/** The rows of one tab, sorted. A search looks across every market (not only the open tab), at the symbol, its
 *  display form and the full name. */
export function arrange<Q extends TlQuote>(quotes: readonly Q[], tab: TlTab, ctx: TlContext): Q[] {
  const needle = String(ctx.search ?? '').trim().toLowerCase().replace(/[/\s]/g, '').slice(0, 40);
  const hit = (q: Q) => !needle || q.symbol.toLowerCase().includes(needle) || q.name.toLowerCase().replace(/\s/g, '').includes(needle);
  const change = (q: Q) => (q.stale ? null : dayChangeBp(q.bid, ctx.day[q.symbol]));
  const index = new Map(quotes.map((q, i) => [q.symbol, i] as const));
  if (needle) return quotes.filter(hit);
  const sorted = (list: Q[]): Q[] => {
    if (ctx.sort === 'name') return list.sort(byName);
    if (ctx.sort === 'change') return list.sort((a, b) => (change(b) ?? -Infinity) - (change(a) ?? -Infinity) || byName(a, b));
    return list;
  };
  switch (tab) {
    case 'favorites': {
      const by = new Map(quotes.map((q) => [q.symbol, q] as const));
      return ctx.favs.map((s) => by.get(s)).filter((q): q is Q => !!q && hit(q));
    }
    case 'most': {
      const rank = new Map(ctx.popular.map((s, i) => [s, i] as const));
      return quotes.filter((q) => rank.has(q.symbol) && hit(q)).sort((a, b) => rank.get(a.symbol)! - rank.get(b.symbol)!);
    }
    case 'movers':
      // Biggest moves either way first; markets without a known day open are left out (no claimed move).
      return quotes.filter((q) => change(q) !== null && hit(q)).sort((a, b) => Math.abs(change(b)!) - Math.abs(change(a)!) || byName(a, b));
    case 'majors':
      return sorted(quotes.filter((q) => MAJORS.includes(q.symbol) && hit(q)).sort((a, b) => MAJORS.indexOf(a.symbol) - MAJORS.indexOf(b.symbol)));
    default:
      return sorted(quotes.filter((q) => q.category === tab && hit(q)).sort((a, b) => index.get(a.symbol)! - index.get(b.symbol)!));
  }
}

/** Favourites: add or remove one market (at most 40, well-formed symbols only). */
export function toggleFav(favs: readonly string[], symbol: string): string[] {
  if (!isSymbol(symbol)) return [...favs];
  return favs.includes(symbol) ? favs.filter((s) => s !== symbol) : [...favs, symbol].slice(0, 40);
}

/** Favourites: move one market up (-1) or down (+1); out of range does nothing. */
export function moveFav(favs: readonly string[], symbol: string, dir: -1 | 1): string[] {
  const i = favs.indexOf(symbol), j = i + dir;
  if (i < 0 || j < 0 || j >= favs.length) return [...favs];
  const out = [...favs];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** A stored favourites list, kept only if it is a short list of well-formed symbols (shared with the terminal). */
export const isFavList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 40 && v.every(isSymbol);

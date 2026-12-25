// Numbers and filters for the Markets page. Pure and tested. Prices arrive as decimal strings; they are turned into
// whole numbers (BigInt) so no float rounding creeps in. Changes and spreads are in basis points (1 bp = 0.01%).
// "Change" counts from the first price this page saw: the feed has no daily open, so we never claim a 24 h change.

export interface BoardQuote { symbol: string; name: string; bid: string; ask: string; category?: string; stale?: boolean }

const DEC = /^\d{1,18}(\.\d{1,12})?$/;

/** A decimal string as a whole number and its number of decimals, or null for anything else. */
export function units(s: unknown): { v: bigint; scale: number } | null {
  if (typeof s !== 'string' || !DEC.test(s)) return null;
  const [i, f = ''] = s.split('.');
  return { v: BigInt(i! + f), scale: f.length };
}

const align = (a: { v: bigint; scale: number }, b: { v: bigint; scale: number }): [bigint, bigint] => {
  const s = Math.max(a.scale, b.scale);
  return [a.v * 10n ** BigInt(s - a.scale), b.v * 10n ** BigInt(s - b.scale)];
};

/** Twice the mid price (bid + ask) at a shared scale; enough for ratios. Null when a price is missing or odd. */
function twiceMid(q: { bid: string; ask: string }): { v: bigint; scale: number } | null {
  const b = units(q.bid), a = units(q.ask);
  if (!b || !a) return null;
  const [x, y] = align(b, a);
  return { v: x + y, scale: Math.max(b.scale, a.scale) };
}

/** Change from `from` to `to` in basis points, rounded toward zero. Null if either price is unusable or zero. */
export function changeBp(from: { bid: string; ask: string }, to: { bid: string; ask: string }): number | null {
  const f = twiceMid(from), t = twiceMid(to);
  if (!f || !t || f.v === 0n) return null;
  const [a, b] = align(f, t);
  return Number(((b - a) * 10_000n) / a);
}

/** Spread as a share of the price, in parts per million (so EURUSD and BTCUSD can be compared; crypto spreads are
 *  often well under 0.01%). */
export function spreadPpm(q: { bid: string; ask: string }): number | null {
  const b = units(q.bid), a = units(q.ask);
  const m = twiceMid(q);
  if (!b || !a || !m || m.v === 0n) return null;
  const [x, y] = align(b, a);
  if (y < x) return null;
  return Number(((y - x) * 2_000_000n) / m.v);
}

/** "+1.25%", "-0.04%", "0.00%". */
export function formatBp(bp: number | null): string {
  if (bp === null || !Number.isFinite(bp)) return '—';
  const sign = bp > 0 ? '+' : bp < 0 ? '-' : '';
  const n = Math.abs(Math.trunc(bp));
  return `${sign}${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}%`;
}

/** Parts per million as a percent with four decimals: 21 → "0.0021%". */
export function formatPpm(ppm: number | null): string {
  if (ppm === null || !Number.isFinite(ppm) || ppm < 0) return '—';
  const n = Math.trunc(ppm);
  return `${Math.floor(n / 10_000)}.${String(n % 10_000).padStart(4, '0')}%`;
}

export const MARKET_TABS = ['all', 'crypto', 'forex', 'metals', 'energy', 'indices', 'stocks'] as const;
export type MarketTab = (typeof MARKET_TABS)[number];

/** Quotes in one tab whose symbol or name contains the search text (plain text match, at most 40 characters). */
export function filterQuotes<Q extends BoardQuote>(quotes: readonly Q[], tab: string, search: string): Q[] {
  const cat = (MARKET_TABS as readonly string[]).includes(tab) ? tab : 'all';
  const needle = String(search ?? '').trim().toLowerCase().slice(0, 40);
  return quotes.filter((q) => (cat === 'all' || q.category === cat) && (!needle || q.symbol.toLowerCase().includes(needle) || q.name.toLowerCase().includes(needle)));
}

/** Tabs worth showing: "all" plus each category that has at least one market. */
export function tabsFor(quotes: readonly BoardQuote[]): MarketTab[] {
  return MARKET_TABS.filter((c) => c === 'all' || quotes.some((q) => q.category === c));
}

/** `bp`: change in basis points (up, down) or spread in parts per million (tight). */
export interface Pick { symbol: string; bp: number }

/** The three overview cards: biggest moves up and down since the page opened, and the lowest relative spreads (ppm). */
export function highlights(quotes: readonly BoardQuote[], first: ReadonlyMap<string, { bid: string; ask: string }>, n = 3): { up: Pick[]; down: Pick[]; tight: Pick[] } {
  const moves: Pick[] = [];
  const spreads: Pick[] = [];
  for (const q of quotes) {
    if (q.stale) continue;
    const base = first.get(q.symbol);
    const c = base ? changeBp(base, q) : null;
    if (c !== null) moves.push({ symbol: q.symbol, bp: c });
    const s = spreadPpm(q);
    if (s !== null) spreads.push({ symbol: q.symbol, bp: s });
  }
  return {
    up: moves.filter((m) => m.bp > 0).sort((a, b) => b.bp - a.bp).slice(0, n),
    down: moves.filter((m) => m.bp < 0).sort((a, b) => a.bp - b.bp).slice(0, n),
    tight: spreads.sort((a, b) => a.bp - b.bp).slice(0, n),
  };
}

/** The market groups on the Markets page, in the owner's order (2026-12-13): Forex, Crypto, Metals, then Energy. */
export const GROUPS = ['forex', 'crypto', 'metals', 'energy'] as const;
export type Group = (typeof GROUPS)[number];

/** One group's three cards: current prices, the biggest moves either way since the page opened, the lowest spreads.
 *  Old (stale) prices never count as a move or a spread; in "prices" they stay, marked by the caller. */
export function groupCards<Q extends BoardQuote>(quotes: readonly Q[], first: ReadonlyMap<string, { bid: string; ask: string }>, group: string, n = 4): { prices: Q[]; moves: Pick[]; tight: Pick[] } {
  const mine = quotes.filter((q) => q.category === group);
  const moves: Pick[] = [];
  const tight: Pick[] = [];
  for (const q of mine) {
    if (q.stale) continue;
    const base = first.get(q.symbol);
    const c = base ? changeBp(base, q) : null;
    if (c !== null) moves.push({ symbol: q.symbol, bp: c });
    const s = spreadPpm(q);
    if (s !== null) tight.push({ symbol: q.symbol, bp: s });
  }
  return {
    prices: mine.slice(0, n),
    moves: moves.sort((a, b) => Math.abs(b.bp) - Math.abs(a.bp) || a.symbol.localeCompare(b.symbol)).slice(0, n),
    tight: tight.sort((a, b) => a.bp - b.bp || a.symbol.localeCompare(b.symbol)).slice(0, n),
  };
}

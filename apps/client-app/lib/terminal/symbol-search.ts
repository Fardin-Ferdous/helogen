// Symbol search rows (owner, 2026-12-14): the markets offered right now, matched by symbol or name. Browser-safe.
export const SEARCH_KINDS = ['all', 'crypto', 'forex', 'metals', 'energy', 'indices', 'stocks'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
const MAX_ROWS = 100;
export interface SearchRow { symbol: string; name: string; category?: string }

/** Rows matching the text (symbol or name, any case; "BTC/USDT" finds BTCUSDT), symbols that start with it first. */
export function searchSymbols<R extends SearchRow>(rows: readonly R[], text: string, kind: SearchKind): R[] {
  const k = text.trim().toUpperCase().replace(/[^A-Z0-9 /]/g, '').slice(0, 30);
  const bare = k.replace(/[ /]/g, '');
  const hit = rows.filter((x) => (kind === 'all' || x.category === kind)
    && (!bare || x.symbol.includes(bare) || x.name.toUpperCase().includes(k)));
  const starts = (x: R) => (bare && x.symbol.startsWith(bare) ? 0 : 1);
  return [...hit].sort((a, b) => starts(a) - starts(b)).slice(0, MAX_ROWS);
}

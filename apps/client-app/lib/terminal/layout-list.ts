// Chart layout saving (owner's brief and 8 reference screenshots, 2026-12-14): names for new layouts and copies, the
// Layouts list (search, 4 sort orders) and each row's line "XAU/USD, 1m (Dec 14, 2026, 23:02)". Pure: the server still
// checks every name and layout on its own.
import { isLayoutName, type SavedLayout } from './workspace';
import { splitSymbol } from './symbols';

export const LAYOUT_SORTS = ['nameAsc', 'nameDesc', 'dateAsc', 'dateDesc'] as const;
export type LayoutSort = (typeof LAYOUT_SORTS)[number];
export const isLayoutSort = (v: unknown): v is LayoutSort => typeof v === 'string' && (LAYOUT_SORTS as readonly string[]).includes(v);

/** A typed name made safe to send: trimmed, inner runs of spaces made one; null when the server would refuse it. */
export function cleanLayoutName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return isLayoutName(s) ? s : null;
}

/** "<name> copy", then "<name> copy 2", 3… until it is free; cut to fit 40 characters. */
export function copyName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((x) => x.toLowerCase()));
  for (let n = 1; n < 1000; n++) {
    const tail = n === 1 ? ' copy' : ` copy ${n}`;
    const c = `${name.slice(0, 40 - tail.length).trim()}${tail}`;
    if (!used.has(c.toLowerCase())) return c;
  }
  return `${name.slice(0, 30).trim()} copy`;
}

/** Layouts whose name has every word typed (any case), in the chosen order. */
export function listLayouts(list: readonly SavedLayout[], query: string, sort: LayoutSort): SavedLayout[] {
  const words = query.toLowerCase().slice(0, 40).split(/\s+/).filter(Boolean);
  const hit = list.filter((l) => words.every((w) => l.name.toLowerCase().includes(w)));
  const byName = (a: SavedLayout, b: SavedLayout) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  return [...hit].sort(
    sort === 'nameAsc' ? byName : sort === 'nameDesc' ? (a, b) => byName(b, a) : sort === 'dateAsc' ? (a, b) => a.at - b.at : (a, b) => b.at - a.at,
  );
}

/** Market as BASE/QUOTE where it splits (XAU/USD), else as stored. */
export function pairText(symbol: string): string {
  const p = splitSymbol(symbol);
  return p ? `${p.base}/${p.quote}` : symbol;
}

/** "XAU/USD, 1m (Dec 14, 2026, 23:02)": first chart's market and frame, and when it was last changed (local time). */
export function layoutLine(l: SavedLayout, frame: (tf: number) => string, timeZone?: string): string {
  const c = l.data.charts[0];
  const d = new Date(l.at);
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(timeZone ? { timeZone } : {}) });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? { timeZone } : {}) });
  return c ? `${pairText(c.symbol)}, ${frame(c.tf)} (${date}, ${time})` : `(${date}, ${time})`;
}

// The drawing toolbar's registry (owner's brief 2026-12-14, "TradingView-style drawing toolbar"): which buttons the
// left rail has, which menu sections each button opens, the cursors, the keyboard shortcuts, the recent tools and the
// tool search. Pure: no React, no DOM. The drawing itself lives in shapes.ts (model) and app/_chart/shapes-layer.tsx.
import { SHAPE_TOOLS, isShapeKind, toolDef, type ShapeGroup, type ShapeKind } from './shapes';

/** Rail buttons with a menu, top to bottom, and the sections each menu lists (with their headings). */
export const RAIL = [
  { key: 'lines', sections: ['lines', 'channels', 'pitchforks'], first: 'trend' },
  { key: 'fib', sections: ['fib', 'gann'], first: 'fib' },
  { key: 'patterns', sections: ['patterns', 'elliott', 'cyclic'], first: 'xabcd' },
  { key: 'forecast', sections: ['positions', 'forecast', 'volume', 'measure'], first: 'long' },
  { key: 'shapes', sections: ['shapes', 'brushes', 'arrows'], first: 'brush' },
  { key: 'notes', sections: ['notes', 'labels', 'media'], first: 'text' },
] as const satisfies readonly { key: string; sections: readonly ShapeGroup[]; first: ShapeKind }[];
export type RailKey = (typeof RAIL)[number]['key'];
export const RAIL_KEYS: readonly RailKey[] = RAIL.map((r) => r.key);
export const railOf = (k: ShapeKind): RailKey | null => RAIL.find((r) => (r.sections as readonly ShapeGroup[]).includes(toolDef(k).group))?.key ?? null;
/** The tools of a menu section, in menu order. */
export const sectionTools = (g: ShapeGroup): ShapeKind[] => SHAPE_TOOLS.filter((d) => d.group === g).map((d) => d.id);

/** Last tool used from each rail button (the button shows it). */
export const isRailLast = (v: unknown): v is Partial<Record<RailKey, ShapeKind>> => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.entries(v).every(([g, k]) => (RAIL_KEYS as readonly string[]).includes(g) && isShapeKind(k) && railOf(k) === g);

/* ---------------- cursors ---------------- */
/** How the pointer looks and acts when no drawing tool is chosen. */
export const CURSORS = ['cross', 'dot', 'arrow', 'demo', 'magic', 'eraser'] as const;
export type Cursor = (typeof CURSORS)[number];
export const isCursor = (v: unknown): v is Cursor => typeof v === 'string' && (CURSORS as readonly string[]).includes(v);

/* ---------------- magnet ---------------- */
/** Weak: snaps to a bar's open/high/low/close when the pointer is near it. Strong: always to the nearest of them. */
export const MAGNETS = ['weak', 'strong'] as const;
export type MagnetMode = (typeof MAGNETS)[number];
export const isMagnetMode = (v: unknown): v is MagnetMode => v === 'weak' || v === 'strong';

/* ---------------- keyboard shortcuts ---------------- */
export interface Shortcut { key: string; shift?: boolean }
/** Alt (Option on a Mac) + key; the reference uses the same letters. */
export const SHORTCUTS: Partial<Record<ShapeKind, Shortcut>> = {
  trend: { key: 't' }, hline: { key: 'h' }, hray: { key: 'j' }, vline: { key: 'v' }, crossline: { key: 'c' },
  fib: { key: 'f' }, rect: { key: 'r', shift: true },
};
/** "Alt + T" (or "⌥ T" on a Mac). */
export function shortcutText(s: Shortcut, mac: boolean): string {
  const k = s.key.toUpperCase();
  return mac ? `${s.shift ? '⇧' : ''}⌥ ${k}` : `Alt + ${s.shift ? 'Shift + ' : ''}${k}`;
}
/** The tool a key press asks for: Alt (+ Shift) + letter, no Ctrl or ⌘. Uses `code` so other keyboard layouts work. */
export function toolForKey(e: { altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; code?: string; key: string }): ShapeKind | null {
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  const k = e.code && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  for (const [tool, s] of Object.entries(SHORTCUTS) as [ShapeKind, Shortcut][]) if (s.key === k && Boolean(s.shift) === e.shiftKey) return tool;
  return null;
}

/* ---------------- recent tools ---------------- */
export const RECENT_MAX = 8;
export const isRecentTools = (v: unknown): v is ShapeKind[] => Array.isArray(v) && v.length <= RECENT_MAX && v.every(isShapeKind) && new Set(v).size === v.length;
/** The tool just used goes first; the list stays short. */
export const pushRecent = (list: readonly ShapeKind[], k: ShapeKind): ShapeKind[] => [k, ...list.filter((x) => x !== k)].slice(0, RECENT_MAX);

/* ---------------- collapsed menu sections ---------------- */
export const isCollapsed = (v: unknown): v is ShapeGroup[] => Array.isArray(v) && v.length <= 32 && v.every((g) => typeof g === 'string' && SHAPE_TOOLS.some((d) => d.group === g)) && new Set(v).size === v.length;

/* ---------------- tool search ---------------- */
export const SEARCH_MAX_LEN = 40;
/** Tools whose name (as shown, any language) contains every word typed; an exact name first, then names that start with the words. */
export function searchTools(query: string, nameOf: (k: ShapeKind) => string): ShapeKind[] {
  const q = query.slice(0, SEARCH_MAX_LEN).toLowerCase().trim();
  const all = SHAPE_TOOLS.map((d) => d.id as ShapeKind);
  if (!q) return all;
  const words = q.split(/\s+/);
  const hits = all.filter((k) => { const n = nameOf(k).toLowerCase(); return words.every((w) => n.includes(w)); });
  const rank = (k: ShapeKind) => { const n = nameOf(k).toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : 2; };
  return hits.map((k, i) => [k, i] as const).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
}

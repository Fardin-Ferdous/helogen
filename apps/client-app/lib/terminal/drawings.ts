// Chart drawings for the Helogen terminal: the shapes, the check of what comes back from this browser's storage,
// magnet snapping and undo/redo history. Pure (no React, no DOM), so it is tested on its own.
// Drawings are kept in price and time (not pixels), so they stay in place when zooming or changing the frame.
// Text and stickers are shown as plain SVG text (React escapes them); stickers come from a fixed list only.

export type Pt = { t: number; p: number };
export type Drawing =
  | { kind: 'h'; price: number }
  | { kind: 't'; t1: number; p1: number; t2: number; p2: number }
  | { kind: 'fib'; t1: number; p1: number; t2: number; p2: number }
  | { kind: 'rect'; t1: number; p1: number; t2: number; p2: number }
  | { kind: 'path'; style: 'pattern' | 'brush'; pts: Pt[] }
  | { kind: 'text'; t: number; p: number; text: string }
  | { kind: 'emoji'; t: number; p: number; emoji: string };

/** Drawing tools in the order of the drawing toolbar. 'cross' draws nothing; 'measure' and 'zoom' are temporary. */
export const TOOLS = ['cross', 't', 'h', 'fib', 'pattern', 'rect', 'brush', 'text', 'emoji', 'measure', 'zoom'] as const;
export type Tool = (typeof TOOLS)[number];

/** Fibonacci retracement levels drawn between the two points. */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
/** Points of a pattern (X, A, B, C, D). */
export const PATTERN_POINTS = 5;
export const BRUSH_MAX = 300;
export const TEXT_MAX = 60;
export const PER_SYMBOL_MAX = 50;
/** The only stickers that can be placed (no free emoji text). */
export const STICKERS = ['👍', '👎', '🚀', '🔥', '⚠️', '✅', '❌', '💰'] as const;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const time = (v: unknown): v is number => num(v) && v > 0 && v < 4_102_444_800_000; // before 2100
const pt = (v: unknown): v is Pt => !!v && typeof v === 'object' && time((v as Pt).t) && num((v as Pt).p);
// Text: printable, no control or bidi-override characters.
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/;

export function cleanText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > TEXT_MAX || BAD_TEXT.test(s)) return null;
  return s;
}

export function isDrawing(d: unknown): d is Drawing {
  if (!d || typeof d !== 'object') return false;
  const o = d as Record<string, unknown>;
  switch (o.kind) {
    case 'h': return num(o.price);
    case 't': case 'fib': case 'rect': return time(o.t1) && num(o.p1) && time(o.t2) && num(o.p2);
    case 'path': return (o.style === 'pattern' || o.style === 'brush') && Array.isArray(o.pts) && o.pts.length >= 2
      && o.pts.length <= (o.style === 'pattern' ? PATTERN_POINTS : BRUSH_MAX) && o.pts.every(pt);
    case 'text': return time(o.t) && num(o.p) && cleanText(o.text) === o.text;
    case 'emoji': return time(o.t) && num(o.p) && (STICKERS as readonly string[]).includes(String(o.emoji));
    default: return false;
  }
}

const SYMBOL = /^[A-Z0-9.]{3,16}$/;
/** What this browser saved, checked again before use: anything odd is dropped, never trusted. */
export function isDrawMap(v: unknown): v is Record<string, Drawing[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length <= 60 && entries.every(([k, a]) => SYMBOL.test(k) && Array.isArray(a) && a.length <= PER_SYMBOL_MAX && a.every(isDrawing));
}

/** Magnet: the nearest open, high, low or close of the bar at that time, when it is within `maxPx` on screen. */
export function snap(p: Pt, bar: { o: number; h: number; l: number; c: number } | null, pxPerPrice: number, maxPx = 24, extra: readonly number[] = []): Pt {
  if ((!bar && !extra.length) || !(pxPerPrice > 0)) return p;
  let best = p.p, dist = Infinity;
  // `extra`: indicator values at the bar ("snap to indicators"); maxPx Infinity is the strong magnet.
  for (const v of [...(bar ? [bar.o, bar.h, bar.l, bar.c] : []), ...extra]) { if (!Number.isFinite(v)) continue; const d = Math.abs(v - p.p) * pxPerPrice; if (d < dist) { dist = d; best = v; } }
  return dist <= maxPx ? { t: p.t, p: best } : p;
}

/** Undo/redo for one symbol's drawings. */
export interface History<T = Drawing> { past: T[][]; future: T[][] }
export const EMPTY_HISTORY: History<never> = { past: [], future: [] };
const HISTORY_MAX = 50;
export function record<T>(h: History<T>, before: T[]): History<T> {
  return { past: [...h.past, before].slice(-HISTORY_MAX), future: [] };
}
export function undo<T>(h: History<T>, now: T[]): { h: History<T>; now: T[] } | null {
  const prev = h.past[h.past.length - 1];
  if (!prev) return null;
  return { h: { past: h.past.slice(0, -1), future: [now, ...h.future].slice(0, HISTORY_MAX) }, now: prev };
}
export function redo<T>(h: History<T>, now: T[]): { h: History<T>; now: T[] } | null {
  const next = h.future[0];
  if (!next) return null;
  return { h: { past: [...h.past, now].slice(-HISTORY_MAX), future: h.future.slice(1) }, now: next };
}

/** Ruler text: price change, percent and bars between two points. */
export function measure(a: Pt, b: Pt, digits: number, bars: number): { diff: string; pct: string; bars: number } {
  const d = b.p - a.p;
  const pct = a.p !== 0 ? (d / a.p) * 100 : 0;
  return { diff: `${d >= 0 ? '+' : ''}${d.toFixed(digits)}`, pct: `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, bars };
}

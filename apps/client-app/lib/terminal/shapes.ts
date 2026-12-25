// Chart drawings, version 2 (owner's brief 2026-12-14, "Drawing toolbar"): every tool of the reference's toolbar,
// one shape model for all of them, the per-drawing style (colour, width, line style, text, fill, labels), lock and
// hide, and the checks for what comes back from storage. Pure: no React, no DOM.
//
// A shape keeps its points in price and time (never pixels), so it stays on its bars when zooming, scrolling or
// changing the frame. Drawings saved before this version (lib/terminal/drawings.ts) are still read: shapeOf() turns
// each one into a shape the first time it is shown or edited, nothing is dropped.
import { isChartIcon } from './chart-icons';
import { isDrawing as isLegacy, cleanText, STICKERS, BRUSH_MAX, type Drawing as Legacy, type Pt } from './drawings';

export type { Pt };
/** Menu sections (owner's brief 2026-12-14, the reference's drawing menus): each tool belongs to one, the toolbar's buttons list several. */
export const SHAPE_GROUPS = ['lines', 'channels', 'pitchforks', 'fib', 'gann', 'patterns', 'elliott', 'cyclic', 'positions', 'forecast', 'volume', 'measure', 'shapes', 'brushes', 'arrows', 'notes', 'labels', 'media', 'emoji'] as const;
export type ShapeGroup = (typeof SHAPE_GROUPS)[number];

/** How a tool is placed: a fixed number of clicks, free-hand (press and drag), or many clicks ended with a double-click. */
export type Placing = number | 'free' | 'multi';
/** `stores`: points kept when it differs from the clicks (a position is placed with one click, kept as entry, target, stop). */
export interface ToolDef { id: ShapeKind; group: ShapeGroup; points: Placing; stores?: number; text?: boolean; fill?: boolean; levels?: readonly number[] }

/** Every drawing tool, in toolbar order inside its group. */
export const SHAPE_TOOLS = [
  // Lines
  { id: 'trend', group: 'lines', points: 2 },
  { id: 'ray', group: 'lines', points: 2 },
  { id: 'info', group: 'lines', points: 2 },
  { id: 'extended', group: 'lines', points: 2 },
  { id: 'angle', group: 'lines', points: 2 },
  { id: 'hline', group: 'lines', points: 1 },
  { id: 'hray', group: 'lines', points: 1 },
  { id: 'vline', group: 'lines', points: 1 },
  { id: 'crossline', group: 'lines', points: 1 },
  // Channels
  { id: 'channel', group: 'channels', points: 3, fill: true },
  { id: 'regression', group: 'channels', points: 2, fill: true },
  { id: 'flattop', group: 'channels', points: 3, fill: true },
  { id: 'disjoint', group: 'channels', points: 3, fill: true },
  // Pitchforks
  { id: 'pitchfork', group: 'pitchforks', points: 3, fill: true },
  { id: 'schiff', group: 'pitchforks', points: 3, fill: true },
  { id: 'modschiff', group: 'pitchforks', points: 3, fill: true },
  { id: 'insidepf', group: 'pitchforks', points: 3, fill: true },
  // Fibonacci
  { id: 'fib', group: 'fib', points: 2, fill: true, levels: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618] },
  { id: 'fibext', group: 'fib', points: 3, fill: true, levels: [0, 0.382, 0.618, 1, 1.272, 1.618, 2.618] },
  { id: 'fibchannel', group: 'fib', points: 3, levels: [0, 0.382, 0.618, 1, 1.618] },
  { id: 'fibtime', group: 'fib', points: 2, levels: [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89] },
  { id: 'fibfan', group: 'fib', points: 2, levels: [0.25, 0.382, 0.5, 0.618, 0.75] },
  { id: 'fibtrendtime', group: 'fib', points: 3, levels: [0, 0.382, 0.618, 1, 1.382, 1.618, 2, 2.618] },
  { id: 'fibcircles', group: 'fib', points: 2, levels: [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618] },
  { id: 'fibspiral', group: 'fib', points: 2 },
  { id: 'fibarcs', group: 'fib', points: 2, levels: [0.236, 0.382, 0.5, 0.618, 0.786, 1] },
  { id: 'fibwedge', group: 'fib', points: 3, levels: [0.236, 0.382, 0.5, 0.618, 0.786, 1] },
  { id: 'pitchfan', group: 'fib', points: 3, levels: [0.25, 0.382, 0.5, 0.618, 0.75] },
  // Gann
  { id: 'gannbox', group: 'gann', points: 2, levels: [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] },
  { id: 'gannsqfixed', group: 'gann', points: 1 },
  { id: 'gannsq', group: 'gann', points: 2 },
  { id: 'gannfan', group: 'gann', points: 2 },
  // Patterns
  { id: 'xabcd', group: 'patterns', points: 5 },
  { id: 'cypher', group: 'patterns', points: 5 },
  { id: 'headshoulders', group: 'patterns', points: 7, fill: true },
  { id: 'abcd', group: 'patterns', points: 4 },
  { id: 'triangle_pattern', group: 'patterns', points: 4 },
  { id: 'threedrives', group: 'patterns', points: 7 },
  // Elliott waves
  { id: 'elliott', group: 'elliott', points: 6 },
  { id: 'ellcorr', group: 'elliott', points: 4 },
  { id: 'elltri', group: 'elliott', points: 6 },
  { id: 'elldouble', group: 'elliott', points: 4 },
  { id: 'elltriple', group: 'elliott', points: 6 },
  // Cycles
  { id: 'cyclic', group: 'cyclic', points: 2 },
  { id: 'timecycles', group: 'cyclic', points: 2 },
  { id: 'sine', group: 'cyclic', points: 2 },
  // Positions, forecasting, volume, measuring
  { id: 'long', group: 'positions', points: 1, stores: 3 },
  { id: 'short', group: 'positions', points: 1, stores: 3 },
  { id: 'forecast', group: 'forecast', points: 2 },
  { id: 'barspattern', group: 'forecast', points: 2, stores: 3 },
  { id: 'ghostfeed', group: 'forecast', points: 'multi' },
  { id: 'sector', group: 'forecast', points: 3, fill: true },
  { id: 'avwap', group: 'volume', points: 1 },
  { id: 'frvp', group: 'volume', points: 2, fill: true },
  { id: 'avp', group: 'volume', points: 1, fill: true },
  { id: 'pricerange', group: 'measure', points: 2 },
  { id: 'daterange', group: 'measure', points: 2 },
  { id: 'dprange', group: 'measure', points: 2 },
  // Shapes
  { id: 'rect', group: 'shapes', points: 2, fill: true },
  { id: 'rotrect', group: 'shapes', points: 3, fill: true },
  { id: 'path', group: 'shapes', points: 'multi' },
  { id: 'circle', group: 'shapes', points: 2, fill: true },
  { id: 'ellipse', group: 'shapes', points: 2, fill: true },
  { id: 'polyline', group: 'shapes', points: 'multi' },
  { id: 'triangle', group: 'shapes', points: 3, fill: true },
  { id: 'arc', group: 'shapes', points: 3 },
  { id: 'curve', group: 'shapes', points: 3 },
  { id: 'doublecurve', group: 'shapes', points: 3 },
  // Brushes
  { id: 'brush', group: 'brushes', points: 'free' },
  { id: 'highlighter', group: 'brushes', points: 'free' },
  // Arrows
  { id: 'arrowmarker', group: 'arrows', points: 2 },
  { id: 'arrow', group: 'arrows', points: 2 },
  { id: 'arrowup', group: 'arrows', points: 1 },
  { id: 'arrowdown', group: 'arrows', points: 1 },
  // Text and notes
  { id: 'text', group: 'notes', points: 1, text: true },
  { id: 'anchored', group: 'notes', points: 1, text: true },
  { id: 'note', group: 'notes', points: 1, text: true },
  { id: 'pricenote', group: 'notes', points: 2 },
  // Labels and comments
  { id: 'pin', group: 'labels', points: 1, text: true },
  { id: 'table', group: 'labels', points: 1, text: true },
  { id: 'callout', group: 'labels', points: 2, text: true },
  { id: 'comment', group: 'labels', points: 1, text: true },
  { id: 'pricelabel', group: 'labels', points: 1 },
  { id: 'signpost', group: 'labels', points: 1, text: true },
  { id: 'flag', group: 'labels', points: 1 },
  // Media: a picture from this device
  { id: 'image', group: 'media', points: 2 },
  // Emojis and stickers (their own toolbar button)
  { id: 'emoji', group: 'emoji', points: 1 },
  { id: 'icon', group: 'emoji', points: 1 },
] as const satisfies readonly { id: string; group: ShapeGroup; points: Placing; stores?: number; text?: boolean; fill?: boolean; levels?: readonly number[] }[];

export type ShapeKind = (typeof SHAPE_TOOLS)[number]['id'];
const DEFS = new Map<string, ToolDef>(SHAPE_TOOLS.map((d) => [d.id, d as ToolDef]));
export const toolDef = (k: ShapeKind): ToolDef => DEFS.get(k)!;
export const isShapeKind = (v: unknown): v is ShapeKind => typeof v === 'string' && DEFS.has(v);

/** Tools that are not shapes: the pointer, the ruler and the zoom area. */
export type Tool = 'cross' | 'measure' | 'zoom' | ShapeKind;
export const isTool = (v: unknown): v is Tool => v === 'cross' || v === 'measure' || v === 'zoom' || isShapeKind(v);

/* ---------------- style ---------------- */
/** The colour choices offered (TradingView-like palette, readable on the dark and the light chart). */
export const SHAPE_COLORS = ['#2962FF', '#089981', '#F23645', '#FF9800', '#F7C948', '#9C27B0', '#00BCD4', '#E91E63', '#787B86', '#FFFFFF', '#131722'] as const;
export const SHAPE_WIDTHS = [1, 2, 3, 4] as const;
export const SHAPE_DASHES = ['solid', 'dashed', 'dotted'] as const;
export type Dash = (typeof SHAPE_DASHES)[number];
export const SHAPE_FONT_SIZES = [10, 12, 14, 16, 20, 24, 28] as const;
export const SHAPE_TEXT_MAX = 200;
export const SHAPES_PER_SYMBOL = 200;
const MULTI_MAX = 40;

export interface Shape {
  id: string;
  kind: ShapeKind;
  pts: Pt[];
  color: string;
  width: 1 | 2 | 3 | 4;
  dash: Dash;
  /** Shapes with an area: filled with the colour at low opacity. */
  fill: boolean;
  /** Fibonacci/Gann levels, ranges and positions: numbers on the chart. */
  labels: boolean;
  text?: string;
  textColor?: string;
  size?: number;
  emoji?: string;
  /** Anchored text: where on the chart area it sits, as 0–1 of the width and height. */
  at?: { x: number; y: number };
  locked?: boolean;
  hidden?: boolean;
  /** Icons tool: which icon (lib/terminal/chart-icons.ts). */
  icon?: string;
  /** Image tool: the picture's id in this browser's picture store (lib/terminal/chart-images.ts). */
  img?: string;
  /** Long/short position: account size (in the quote currency) and risk per trade in percent; the size follows. */
  acct?: number;
  risk?: number;
  /** Long/short position: the target (profit) and stop area colours. */
  tpc?: string;
  slc?: string;
  /** The customer's own name for the drawing (object tree). */
  name?: string;
  /** Whole drawing opacity, 0.1–1 (1 when not set). */
  op?: number;
  /** Straight lines (trend line, info line): run on past the first or the second point to the chart's edge. */
  extL?: boolean;
  extR?: boolean;
  /** Trend lines and rays: show the price change, percent and bars at the second point. */
  stats?: boolean;
  /** Level tools (Fibonacci, Gann box): the customer's own levels, and for retracement/extension a colour each. */
  lv?: number[];
  lvc?: string[];
}

/** Lines that can run past their points (Extend left / right in their settings). */
export const EXTENDABLE: ReadonlySet<ShapeKind> = new Set<ShapeKind>(['trend', 'info']);
/** Lines that can show their price change. */
export const HAS_STATS: ReadonlySet<ShapeKind> = new Set<ShapeKind>(['trend', 'ray', 'extended']);
/** Level tools that colour each level on its own. */
export const LEVEL_COLOURS: ReadonlySet<ShapeKind> = new Set<ShapeKind>(['fib', 'fibext']);
export const LEVELS_MAX = 24;
export const LEVEL_MIN = -50;
export const LEVEL_MAX = 1000;
export const NAME_MAX = 40;
export const OPACITIES = [0.25, 0.5, 0.75, 1] as const;
/** A drawing name: trimmed, one line, 1–40 characters, no control or markup characters; null when it is not usable. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= NAME_MAX && !BAD_TEXT.test(s) && !/[\n<>]/.test(s) ? s : null;
}
/** Levels typed by the customer: numbers in range, at most 24, no repeats, low to high; null when any is bad. */
export function cleanLevels(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > LEVELS_MAX) return null;
  if (!v.every((x) => num(x) && x >= LEVEL_MIN && x <= LEVEL_MAX)) return null;
  const out = [...new Set((v as number[]).map((x) => Math.round(x * 10_000) / 10_000))].sort((x, y) => x - y);
  return out.length === v.length ? out : null;
}
/** The levels a drawing uses: its own, else the tool's. */
export const levelsOf = (s: Shape): readonly number[] => s.lv ?? toolDef(s.kind).levels ?? [];

const GROUP_COLOR: Record<ShapeGroup, string> = {
  lines: '#2962FF', channels: '#2962FF', pitchforks: '#2962FF', fib: '#FF9800', gann: '#FF9800', patterns: '#2962FF', elliott: '#2962FF', cyclic: '#2962FF',
  positions: '#2962FF', forecast: '#2962FF', volume: '#2962FF', measure: '#2962FF', shapes: '#9C27B0', brushes: '#F23645', arrows: '#2962FF', notes: '#2962FF', labels: '#2962FF', media: '#2962FF', emoji: '#2962FF',
};
/** A new shape with the tool's default style. `id` comes from the caller (random, local). */
export function newShape(kind: ShapeKind, pts: Pt[], id: string, extra: Partial<Shape> = {}): Shape {
  const d = toolDef(kind);
  return {
    id, kind, pts, color: kind === 'highlighter' ? '#F7C948' : GROUP_COLOR[d.group], width: kind === 'highlighter' ? 4 : 2, dash: 'solid',
    fill: Boolean(d.fill) && kind !== 'channel', labels: true, ...(d.text ? { text: '', textColor: '#FFFFFF', size: 14 } : {}), ...extra,
  };
}

/* ---------------- checks (storage, saved layouts, server) ---------------- */
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const time = (v: unknown): v is number => num(v) && v > 0 && v < 4_102_444_800_000; // before 2100
const isPt = (v: unknown): v is Pt => !!v && typeof v === 'object' && time((v as Pt).t) && num((v as Pt).p) && Object.keys(v).length === 2;
const HEX = /^#[0-9A-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{4,40}$/;
// Printable text only: no control or bidi-override characters (they could disguise what a note says).
const BAD_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/;

export function cleanShapeText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\r\n?/g, '\n').trim();
  if (s.length > SHAPE_TEXT_MAX || BAD_TEXT.test(s) || s.split('\n').length > 8) return null;
  return s;
}

const SHAPE_KEYS = new Set(['id', 'kind', 'pts', 'color', 'width', 'dash', 'fill', 'labels', 'text', 'textColor', 'size', 'emoji', 'at', 'locked', 'hidden', 'acct', 'risk', 'icon', 'img', 'name', 'op', 'extL', 'extR', 'stats', 'lv', 'lvc', 'tpc', 'slc']);
export function isShape(v: unknown): v is Shape {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (!Object.keys(o).every((k) => SHAPE_KEYS.has(k))) return false;
  if (typeof o.id !== 'string' || !ID.test(o.id) || !isShapeKind(o.kind)) return false;
  const d = toolDef(o.kind);
  if (!Array.isArray(o.pts) || !o.pts.every(isPt)) return false;
  const n = o.pts.length;
  if (typeof d.points === 'number' ? n !== (d.stores ?? d.points) : d.points === 'free' ? n < 2 || n > BRUSH_MAX : n < 2 || n > MULTI_MAX) return false;
  if (typeof o.color !== 'string' || !HEX.test(o.color)) return false;
  if (!(SHAPE_WIDTHS as readonly unknown[]).includes(o.width) || !(SHAPE_DASHES as readonly unknown[]).includes(o.dash)) return false;
  if (typeof o.fill !== 'boolean' || typeof o.labels !== 'boolean') return false;
  if (o.text !== undefined && cleanShapeText(o.text) !== o.text) return false;
  if (o.textColor !== undefined && (typeof o.textColor !== 'string' || !HEX.test(o.textColor))) return false;
  if (o.size !== undefined && !(SHAPE_FONT_SIZES as readonly unknown[]).includes(o.size)) return false;
  if (o.emoji !== undefined && !(STICKERS as readonly unknown[]).includes(o.emoji)) return false;
  if (o.kind === 'emoji' && o.emoji === undefined) return false;
  if (o.at !== undefined) {
    const a = o.at as Record<string, unknown>;
    if (!a || typeof a !== 'object' || Object.keys(a).length !== 2 || !num(a.x) || !num(a.y) || a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1) return false;
  }
  if (o.locked !== undefined && typeof o.locked !== 'boolean') return false;
  if (o.hidden !== undefined && typeof o.hidden !== 'boolean') return false;
  if (o.acct !== undefined && !(num(o.acct) && o.acct > 0 && o.acct <= ACCT_MAX)) return false;
  if (o.risk !== undefined && !(num(o.risk) && o.risk > 0 && o.risk <= 100)) return false;
  if ((o.acct !== undefined || o.risk !== undefined) && o.kind !== 'long' && o.kind !== 'short') return false;
  for (const k of ['tpc', 'slc'] as const) if (o[k] !== undefined && (typeof o[k] !== 'string' || !HEX.test(o[k]) || (o.kind !== 'long' && o.kind !== 'short'))) return false;
  if ((o.kind === 'icon') !== (o.icon !== undefined) || (o.icon !== undefined && !isChartIcon(o.icon))) return false;
  if (o.name !== undefined && cleanName(o.name) !== o.name) return false;
  if (o.op !== undefined && !(num(o.op) && o.op >= 0.1 && o.op <= 1)) return false;
  if ((o.extL !== undefined || o.extR !== undefined) && (!EXTENDABLE.has(o.kind) || (o.extL !== undefined && typeof o.extL !== 'boolean') || (o.extR !== undefined && typeof o.extR !== 'boolean'))) return false;
  if (o.stats !== undefined && (!HAS_STATS.has(o.kind) || typeof o.stats !== 'boolean')) return false;
  if (o.lv !== undefined) {
    const lv = cleanLevels(o.lv);
    if (!d.levels || !lv || lv.length !== (o.lv as unknown[]).length || lv.some((x, i) => x !== (o.lv as number[])[i])) return false;
  }
  if (o.lvc !== undefined) {
    if (!LEVEL_COLOURS.has(o.kind) || !Array.isArray(o.lvc) || o.lvc.length !== levelsOf(o as unknown as Shape).length || !o.lvc.every((x) => typeof x === 'string' && HEX.test(x))) return false;
  }
  if ((o.kind === 'image') !== (o.img !== undefined) || (o.img !== undefined && (typeof o.img !== 'string' || !ID.test(o.img)))) return false;
  return true;
}

/** A stored drawing: a shape, or one saved before version 2. */
export type AnyDrawing = Shape | Legacy;
export const isAnyDrawing = (v: unknown): v is AnyDrawing => isShape(v) || isLegacy(v);
const SYMBOL = /^[A-Z0-9.]{3,16}$/;
/** What this browser saved, checked again before use: anything odd fails the whole map (then nothing is trusted). */
export function isShapeMap(v: unknown): v is Record<string, AnyDrawing[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length <= 60 && entries.every(([k, a]) => SYMBOL.test(k) && Array.isArray(a) && a.length <= SHAPES_PER_SYMBOL && a.every(isAnyDrawing));
}

/** Any stored drawing as a shape. Old drawings get a stable id from their place in the list. */
export function shapeOf(d: AnyDrawing, i: number): Shape {
  if (isShape(d)) return d;
  const id = `old-${i}`;
  switch (d.kind) {
    case 'h': return newShape('hline', [{ t: 1, p: d.price }], id); // a horizontal line ignores its time
    case 't': return newShape('trend', [{ t: d.t1, p: d.p1 }, { t: d.t2, p: d.p2 }], id);
    case 'fib': return newShape('fib', [{ t: d.t1, p: d.p1 }, { t: d.t2, p: d.p2 }], id);
    case 'rect': return newShape('rect', [{ t: d.t1, p: d.p1 }, { t: d.t2, p: d.p2 }], id);
    case 'path': return d.style === 'brush' ? newShape('brush', d.pts, id) : d.pts.length === 5 ? newShape('xabcd', d.pts, id) : newShape('polyline', d.pts, id);
    case 'text': return newShape('text', [{ t: d.t, p: d.p }], id, { text: cleanText(d.text) ?? '' });
    case 'emoji': return newShape('emoji', [{ t: d.t, p: d.p }], id, { emoji: d.emoji });
  }
}
export const shapesOf = (list: readonly AnyDrawing[]): Shape[] => list.map(shapeOf);

/* ---------------- editing ---------------- */
/** Every point moved by `dt` ms and `dp` in price (anchored text moves on the screen instead, by the caller). */
export function moveShape(s: Shape, dt: number, dp: number): Shape {
  if (s.kind === 'hline') return { ...s, pts: s.pts.map((q) => ({ t: q.t, p: q.p + dp })) };
  return { ...s, pts: s.pts.map((q) => ({ t: Math.max(1, q.t + dt), p: q.p + dp })) };
}
/** A copy a little to the right and down, with a new id. */
export function duplicateShape(s: Shape, id: string, dt: number, dp: number): Shape {
  const { locked: _l, ...rest } = s;
  void _l;
  return { ...moveShape(rest, dt, dp), id, ...(s.at ? { at: { x: Math.min(1, s.at.x + 0.03), y: Math.min(1, s.at.y + 0.03) } } : {}) };
}

/* ---------------- copy and paste ---------------- */
export const CLIP_MAX = 50;
export interface DrawingClip { sym: string; shapes: Shape[] }
/** What Ctrl + C kept in this browser, checked again before Ctrl + V uses it. */
export function isDrawingClip(v: unknown): v is DrawingClip {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === 2 && typeof o.sym === 'string' && SYMBOL.test(o.sym) && Array.isArray(o.shapes)
    && o.shapes.length >= 1 && o.shapes.length <= CLIP_MAX && o.shapes.every(isShape);
}
/** Pasted copies: new ids, unlocked; on the same market a little to the right so they are seen, elsewhere in place.
 *  Only as many as still fit under the per-market limit. */
export function pasteShapes(clip: DrawingClip, sym: string, have: number, ids: () => string, barMs: number): Shape[] {
  const room = Math.max(0, SHAPES_PER_SYMBOL - have);
  const dt = clip.sym === sym ? barMs * 3 : 0;
  return clip.shapes.slice(0, room).map((x) => duplicateShape(x, ids(), dt, 0));
}

/* ---------------- numbers shown on the chart ---------------- */
/** Points kept for tools placed with fewer clicks than they store (positions, bars pattern). */
export function expandPoints(kind: ShapeKind, pts: Pt[], barMs: number, span = 0): Pt[] {
  if (kind === 'long' || kind === 'short') { const q = positionPoints(pts[0]!, kind, barMs, span); return q.every((x) => x.p > 0) ? q : positionPoints(pts[0]!, kind, barMs); }
  // Bars pattern: the copy starts one bar after the copied range, at the range's start price.
  if (kind === 'barspattern') { const a = pts[0]!, b = pts[1]!; return [a, b, { t: Math.max(a.t, b.t) + barMs, p: a.t <= b.t ? a.p : b.p }]; }
  return pts;
}
export const ACCT_MAX = 1e12;
export const POSITION_DEFAULTS = { acct: 1000, risk: 1 } as const;
/** Long/short position: entry, target and stop. Target and stop start 2% and 1% away; width 20 bars. */
export function positionPoints(entry: Pt, side: 'long' | 'short', barMs: number, span = 0): Pt[] {
  const up = side === 'long' ? 1 : -1;
  const t2 = entry.t + barMs * 20;
  // With the visible price range known, target and stop sit 12% and 6% of it away, so the box fits any frame.
  if (span > 0 && Number.isFinite(span)) return [entry, { t: t2, p: entry.p + span * 0.12 * up }, { t: t2, p: entry.p - span * 0.06 * up }];
  return [entry, { t: t2, p: entry.p * (1 + 0.02 * up) }, { t: t2, p: entry.p * (1 - 0.01 * up) }];
}
/** Target and stop distance, percent and reward:risk of a position drawing. */
export function positionStats(s: Shape, digits: number): { target: string; stop: string; tPct: string; sPct: string; ratio: string } {
  const [e, tg, st] = s.pts as [Pt, Pt, Pt];
  const reward = Math.abs(tg.p - e.p), risk = Math.abs(e.p - st.p);
  const pct = (a: number) => `${((a / (e.p || 1)) * 100).toFixed(2)}%`;
  return { target: reward.toFixed(digits), stop: risk.toFixed(digits), tPct: pct(reward), sPct: pct(risk), ratio: risk > 0 ? (reward / risk).toFixed(2) : '—' };
}
/** Price, percent and bar count between two points (ranges, info line). */
export function rangeStats(a: Pt, b: Pt, digits: number, bars: number): { diff: string; pct: string; bars: number } {
  const d = b.p - a.p;
  const pct = a.p !== 0 ? (d / a.p) * 100 : 0;
  return { diff: `${d >= 0 ? '+' : ''}${d.toFixed(digits)}`, pct: `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, bars };
}
/** "3d 4h", "45m" for a time span. */
export function spanText(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  const d = Math.floor(m / 1_440), h = Math.floor((m % 1_440) / 60), mm = m % 60;
  return d ? `${d}d${h ? ` ${h}h` : ''}` : h ? `${h}h${mm ? ` ${mm}m` : ''}` : `${mm}m`;
}

/* ---------------- maths that needs the bars ---------------- */
export interface OhlcBar { t: number; o: number; h: number; l: number; c: number; v: number }
/** The bars whose open time is in [t1, t2] (either order); `bars` sorted by time. */
export function barsIn<B extends { t: number }>(bars: readonly B[], t1: number, t2: number): B[] {
  const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
  let a = 0, b = bars.length;
  while (a < b) { const m = (a + b) >> 1; if (bars[m]!.t < lo) a = m + 1; else b = m; }
  const out: B[] = [];
  for (let i = a; i < bars.length && bars[i]!.t <= hi; i++) out.push(bars[i]!);
  return out;
}
/** Regression trend: least-squares line through the closes of the bars between two times, and the standard
 *  deviation of the closes from it (the channel is drawn at ±`dev` deviations). Null with fewer than 2 bars. */
export function regression(bars: readonly OhlcBar[], t1: number, t2: number): { t0: number; t1: number; p0: number; p1: number; sd: number; n: number } | null {
  const list = barsIn(bars, t1, t2);
  const n = list.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  list.forEach((b, i) => { sx += i; sy += b.c; sxx += i * i; sxy += i * b.c; });
  const den = n * sxx - sx * sx;
  const m = den ? (n * sxy - sx * sy) / den : 0;
  const k = (sy - m * sx) / n;
  let ss = 0;
  list.forEach((b, i) => { const r = b.c - (m * i + k); ss += r * r; });
  return { t0: list[0]!.t, t1: list[n - 1]!.t, p0: k, p1: m * (n - 1) + k, sd: Math.sqrt(ss / n), n };
}

/** Long/short position size: account × risk % ÷ distance to the stop (units of the market). */
export function positionSize(s: Shape): { acct: number; risk: number; qty: number; riskAmt: number; rewardAmt: number } {
  const acct = s.acct ?? POSITION_DEFAULTS.acct, risk = s.risk ?? POSITION_DEFAULTS.risk;
  const [e, tg, st] = s.pts as [Pt, Pt, Pt];
  const per = Math.abs(e.p - st.p);
  const riskAmt = (acct * risk) / 100;
  const qty = per > 0 ? riskAmt / per : 0;
  return { acct, risk, qty, riskAmt, rewardAmt: qty * Math.abs(tg.p - e.p) };
}
/** What the real bars did to a long/short position after its entry time, up to its end: the stop or the target hit
 *  first (a bar touching both counts as the stop, the careful reading), or still open with the last close. */
export function positionOutcome(s: Shape, bars: readonly OhlcBar[]): { state: 'waiting' | 'open' | 'target' | 'stop'; at: Pt | null; pnl: number } {
  const [e, tg, st] = s.pts as [Pt, Pt, Pt];
  const long = s.kind === 'long';
  const end = Math.max(e.t, tg.t);
  const list = barsIn(bars, e.t, end);
  if (!list.length) return { state: 'waiting', at: null, pnl: 0 };
  for (const b of list) {
    const stopHit = long ? b.l <= st.p : b.h >= st.p;
    const targetHit = long ? b.h >= tg.p : b.l <= tg.p;
    if (stopHit) return { state: 'stop', at: { t: b.t, p: st.p }, pnl: long ? st.p - e.p : e.p - st.p };
    if (targetHit) return { state: 'target', at: { t: b.t, p: tg.p }, pnl: long ? tg.p - e.p : e.p - tg.p };
  }
  const last = list[list.length - 1]!;
  return { state: 'open', at: { t: last.t, p: last.c }, pnl: long ? last.c - e.p : e.p - last.c };
}
/** Position forecast: did the price reach the target between the two times? Waiting until the target time is past. */
export function forecastOutcome(a: Pt, b: Pt, bars: readonly OhlcBar[]): 'waiting' | 'success' | 'failure' {
  const list = barsIn(bars, a.t, b.t);
  const up = b.p >= a.p;
  if (list.some((x) => (up ? x.h >= b.p : x.l <= b.p))) return 'success';
  const last = bars[bars.length - 1];
  return last && last.t >= b.t ? 'failure' : 'waiting';
}
/** Anchored VWAP from the bar at `from`: Σ(typical price × volume) ÷ Σ volume, one value per bar (null before any volume). */
export function anchoredVwap(bars: readonly OhlcBar[], from: number): { t: number; v: number | null }[] {
  const list = barsIn(bars, from, Infinity);
  let pv = 0, vol = 0;
  return list.map((b) => { pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v; return { t: b.t, v: vol > 0 ? pv / vol : null }; });
}
/** Volume profile of the bars between two times: `rows` price rows from the lowest low to the highest high, each bar's
 *  volume spread over the rows its range covers (up and down volume apart); the busiest row (point of control) and the
 *  rows around it holding 70% of the volume (value area). Null when there is no volume. */
export function volumeProfile(bars: readonly OhlcBar[], t1: number, t2: number, rows = 24): { lo: number; hi: number; step: number; up: number[]; down: number[]; poc: number; vaLo: number; vaHi: number; total: number } | null {
  const list = barsIn(bars, t1, t2).filter((b) => b.v > 0 && Number.isFinite(b.h) && Number.isFinite(b.l));
  if (!list.length) return null;
  const lo = Math.min(...list.map((b) => b.l)), hi = Math.max(...list.map((b) => b.h));
  const n = Math.max(1, Math.min(200, Math.floor(rows)));
  const step = (hi - lo) / n || 1;
  const up = new Array<number>(n).fill(0), down = new Array<number>(n).fill(0);
  for (const b of list) {
    const into = b.c >= b.o ? up : down;
    const span = b.h - b.l;
    if (span <= 0) { into[Math.min(n - 1, Math.floor((b.c - lo) / step))]! += b.v; continue; }
    for (let r = Math.max(0, Math.floor((b.l - lo) / step)); r < n && lo + r * step < b.h; r++) {
      const overlap = Math.min(b.h, lo + (r + 1) * step) - Math.max(b.l, lo + r * step);
      if (overlap > 0) into[r]! += (b.v * overlap) / span;
    }
  }
  const tot = up.map((u, i) => u + down[i]!);
  const total = tot.reduce((x, y) => x + y, 0);
  let poc = 0;
  tot.forEach((v, i) => { if (v > tot[poc]!) poc = i; });
  let vaLo = poc, vaHi = poc, inVa = tot[poc]!;
  while (inVa < total * 0.7 && (vaLo > 0 || vaHi < n - 1)) {
    const below = vaLo > 0 ? tot[vaLo - 1]! : -1, above = vaHi < n - 1 ? tot[vaHi + 1]! : -1;
    if (above >= below) { vaHi++; inVa += above; } else { vaLo--; inVa += below; }
  }
  return { lo, hi, step, up, down, poc, vaLo, vaHi, total };
}
/** Ghost feed: made-up candles that walk through the points the customer clicked (a drawing, never real prices):
 *  `per` candles between each two points, wicks a fixed share of the body. */
export function ghostCandles(pts: readonly Pt[], per: (a: Pt, b: Pt) => number): { t0: number; t1: number; o: number; h: number; l: number; c: number }[] {
  const out: { t0: number; t1: number; o: number; h: number; l: number; c: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const k = Math.max(1, Math.min(60, Math.round(per(a, b))));
    for (let j = 0; j < k; j++) {
      const o = a.p + ((b.p - a.p) * j) / k, c = a.p + ((b.p - a.p) * (j + 1)) / k;
      const w = Math.abs(c - o) * 0.4 + Math.abs(b.p - a.p) * 0.02;
      out.push({ t0: a.t + ((b.t - a.t) * j) / k, t1: a.t + ((b.t - a.t) * (j + 1)) / k, o, c, h: Math.max(o, c) + w, l: Math.min(o, c) - w });
    }
  }
  return out;
}

/* ---------------- tool preferences (favourites) ---------------- */
export const FAV_TOOLS_MAX = 12;
export const isFavTools = (v: unknown): v is ShapeKind[] => Array.isArray(v) && v.length <= FAV_TOOLS_MAX && v.every(isShapeKind) && new Set(v).size === v.length;

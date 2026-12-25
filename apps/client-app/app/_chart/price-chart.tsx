'use client';
// Helogen price chart, shared by every chart on the site (the trading terminal and the home page market view).
// Candles, OHLC bars or a line from real bars only; plain SVG sized to its box (no chart library, nothing loaded from
// outside). Bars sit one slot apart by their order, not their clock time, so a market's weekend or overnight pause leaves
// no empty gap. Wheel (or the +/- buttons, or a two-finger pinch) zooms, dragging scrolls back in time, the crosshair
// shows the price and time on the axes. Drawings are kept in price and time, so they stay in place when zooming.
// Indicators (MA, EMA, Bollinger, RSI, MACD) are computed from the same bars; RSI and MACD get their own strip under the
// price. Volume, when the source gives it, is drawn faintly at the foot of the price area.
//
// variant="terminal" (the web terminal, owner's brief 2026-12-13) adds: closed-session shading with its boundary and
// mark, economic-calendar marks on the time axis, the bar countdown under the price label, the price change in the
// legend, the settings gear, and the extra drawing tools (Fibonacci, pattern, rectangle, brush, text, stickers,
// ruler, zoom area, magnet). Without it the chart looks and behaves exactly as before (home page).
// Prices here are for display only: orders never send them.
import { type ChartIcon } from '@/lib/terminal/chart-icons';
import { autoDraw, AUTO_PREFIX } from '@/lib/terminal/auto-draw';
import { applyStyle, type TemplateStore } from '@/lib/terminal/drawing-templates';
import { IMAGE_TYPES, IMAGE_FILE_MAX, IMAGES_MAX, isImageData, isImageStore, keepUsed, fitSize } from '@/lib/terminal/chart-images';
import { scalePrice, scaleTime } from './axis-scale';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { frameLabel, frameStart } from '@helogen/market/frames';
import { useUI, type MessageKey } from '@helogen/ui';
import { sma, ema, bollinger, rsi, macd, IND, type IndicatorId } from '@/lib/indicators';
import { BRUSH_MAX, snap, measure, type Pt } from '@/lib/terminal/drawings';
import { studyDef, computeStudy, studyTitle, NEEDS_VOLUME, type Study, type Series } from '@/lib/terminal/studies';
import { toolDef, newShape, expandPoints, moveShape, isDrawingClip, pasteShapes, CLIP_MAX, SHAPES_PER_SYMBOL, isShape, cleanShapeText, isShapeKind, type Shape, type ShapeKind, type Tool } from '@/lib/terminal/shapes';
import { shapeBody, handlesOf, type ShapeCtx } from './shapes-layer';
import type { Cursor, MagnetMode } from '@/lib/terminal/tool-menu';
import { barLeftMs, countdownText } from '@/lib/terminal/config';
import { typeBars, BRICK_TYPES, type ChartType } from '@/lib/terminal/chart-types';
import { run as runScript, type Program, type ScriptOut, type ShapeStyle } from '@/lib/terminal/script';
import './price-chart.css';

export type { Drawing } from '@/lib/terminal/drawings';
export type { Shape, Tool } from '@/lib/terminal/shapes';
export interface RawCandle { t: number; o: number; h: number; l: number; c: number; v?: number }
export interface ChartLine { price: number; label: string; tone: 'buy' | 'sell' | 'tp' | 'sl' | 'pending' | 'alert' }
export interface ChartEvent { t: number; title: string; importance: 'high' | 'medium' | 'low' }
/** Another market drawn over this one, rescaled to start at the same place (Compare symbol). Closes in real prices. */
export interface CompareSeries { symbol: string; color: string; bars: readonly { t: number; c: number }[] }
/** A Helogen Script added to the chart. */
export interface ChartStudy { id: string; name: string; prog: Program }
/** Price scale options (corner menu). */
export interface ScaleOptions {
  auto: boolean; lockRatio: boolean; priceOnly: boolean; invert: boolean; mode: 'regular' | 'percent' | 'indexed' | 'log';
  left: boolean; lastLabel: boolean; lastLine: boolean; countdown: boolean; plus: boolean;
}
export const DEFAULT_SCALE: ScaleOptions = { auto: true, lockRatio: false, priceOnly: false, invert: false, mode: 'regular', left: false, lastLabel: true, lastLine: true, countdown: true, plus: true };

const TOP = 30;
/** Date formatters, made once per language, time zone and pattern (making one per label was the slowest part of
 *  every pointer move). Same output as toLocale*String with the same options. */
const FMT_OPTS = {
  my: { month: 'short', year: 'numeric' }, md: { month: 'short', day: 'numeric' },
  mdhm: { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }, hm: { hour: '2-digit', minute: '2-digit' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function dateFmt(locale: string, zone: string | undefined, kind: keyof typeof FMT_OPTS): Intl.DateTimeFormat {
  const key = `${locale}|${zone ?? ''}|${kind}`;
  let f = fmtCache.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, { ...FMT_OPTS[kind], ...(zone ? { timeZone: zone } : {}) }); fmtCache.set(key, f); }
  return f;
}
const widthCache = new Map<string, number>();
/** Width of an axis label in pixels, measured with the label's own font (cached canvas; an estimate on the server). */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function labelWidth(text: string, font: string): number {
  if (measureCtx === undefined) measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  const key = `${font}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  measureCtx.font = font;
  const w = measureCtx.measureText(text).width;
  if (widthCache.size > 2_000) widthCache.clear();
  widthCache.set(key, w);
  return w;
}
// Candles, bars, the line, volume and the grid are painted on a canvas (thousands of bars stay smooth); everything
// that is pointed at (drawings, labels, crosshair, menus) stays SVG on top of it.
const MIN_BARS = 10, MAX_BARS = 2_000;
/** Bars from the left edge at which older history is asked for. */
const OLDER_AT = 150;
/** How long the demonstration cursor's trail stays on screen. */
const TRAIL_MS = 900;

/** One-minute bars grouped into `tf` minutes (UTC-aligned; weeks from Monday, months by calendar). */
export function groupBars(raw: readonly RawCandle[], tf: number): RawCandle[] {
  if (tf <= 1) return [...raw];
  const out: RawCandle[] = [];
  for (const b of raw) {
    const t = frameStart(tf, b.t);
    const last = out[out.length - 1];
    if (last && last.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; if (b.v !== undefined) last.v = (last.v ?? 0) + b.v; }
    else out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
  }
  return out;
}

/** "1m", "45m", "2h", "1D", "2W", "3M" for a frame in minutes. */
export const tfLabel = frameLabel;

function niceStep(range: number, n: number): number {
  const raw = range / n;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
}

const NO_SHAPES: readonly Shape[] = [];
/** A CSS colour (rgb/rgba/#hex, as getComputedStyle gives it) at another opacity, for canvas fills. */
function withAlpha(c: string, a: number): string {
  const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(c);
  if (m) return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a})`;
  const h = /^#([0-9a-f]{6})$/i.exec(c);
  if (h) { const n = parseInt(h[1]!, 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; }
  return c;
}
const NavIcon = ({ d }: { d: string }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
/** What the chart's own menus can do to the view (handed to the right-click and time-axis menus). */
/** Crosshair shared by the charts of a multi-chart grid: a tiny event bus, so a move re-draws only the charts. */
export interface CrossBus { emit: (t: number | null, from: string) => void; on: (fn: (t: number | null, from: string) => void) => () => void }
export function makeCrossBus(): CrossBus {
  const fns = new Set<(t: number | null, from: string) => void>();
  return { emit: (t, from) => { for (const f of fns) f(t, from); }, on: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; } };
}
/** The visible span of a chart, by time, for charts that follow each other's time scale. */
export interface ViewAt { endT: number; count: number }
export interface ChartActs { reset: () => void; lockLine: (t: number | null) => void; locked: number | null }
const isTextTool = (k: ShapeKind) => Boolean(toolDef(k).text);
const IMG_KEY = 'tm_images';
/** Drawings whose look depends on the bars themselves (not only on where they sit). */
const BAR_SHAPES = new Set<string>(['long', 'short', 'forecast', 'barspattern', 'avwap', 'frvp', 'avp', 'regression']);
const CLIP_KEY = 'tm_clip';

export function PriceChart({ symbol, name, digits, raw, tf, type, bid, ask, lines, tool, shapes = NO_SHAPES, onShapes, selected = null, onSelect, newId,
  keepDrawing = false, lockAll = false, hideShapes = false, onShapeMenu, onChartMenu, onTimeMenu, tz: zoneProp, box: boxProp = 0, crossBus, onView, viewAt, precision, rightBars = 3, startBars = 80, paintKey = '', legendShow, watermark = false, sessionBreaks = false, shapeBar, studyList, onStudy, indicators = [], grouped = false, volume = false, wheel = 'always',
  variant, closed = [], events = [], grid = true, askLine = true, countdown = false, magnet = false, magnetMode = 'weak', snapInd = false, cursor = 'cross', sticker = '👍', chartIcon = 'star', drawDefaults, autoDrawTick = 0, utc = false, icon, onToolDone, onSettings, settingsLabel,
  compare = [], studies = [], scaleOpts = DEFAULT_SCALE, hideSeries = false, seriesOnTop = false, labelSide = 'left', legendExtra, corner, onPlus, onShowSeries, onTitle, onFrame, onRemoveStudy, onRemoveCompare,
  onNeedOlder, olderBusy = false, pickBar = null }: {
  symbol: string; name: string; digits: number; raw: readonly RawCandle[]; tf: number; type: ChartType;
  /** Box size for Renko, Kagi, Point & Figure and Range, in price (0 or unset: automatic from ATR 14). */
  box?: number;
  bid: number | null; ask: number | null; lines: readonly ChartLine[]; tool: Tool;
  /** Drawings on this market (terminal). onShapes gets the whole new list after each finished change. */
  shapes?: readonly Shape[]; onShapes?: (next: Shape[]) => void;
  selected?: string | null; onSelect?: (id: string | null) => void; newId?: () => string;
  /** Stay on the drawing tool after a drawing is finished. */
  keepDrawing?: boolean; lockAll?: boolean; hideShapes?: boolean;
  /** Right-click on a drawing / on the chart (screen position; price and time under the pointer for the chart). */
  onShapeMenu?: (id: string, x: number, y: number) => void;
  onChartMenu?: (at: { x: number; y: number; price: number; t: number }, acts: ChartActs) => void;
  /** Right-click or click on the time scale. */
  onTimeMenu?: (at: { x: number; y: number }, acts: ChartActs) => void;
  /** Time zone of the time scale: 'local' or an IANA name (overrides `utc`). */
  tz?: string;
  /** Dashed lines where a new day starts (intraday frames). */
  sessionBreaks?: boolean;
  /** Multi-chart: share the crosshair time with the other charts. */
  crossBus?: CrossBus;
  /** Multi-chart: tells the others where this chart's view is (time of the newest bar on screen, bars on screen). */
  onView?: (v: ViewAt) => void;
  /** Multi-chart: follow another chart's view. */
  viewAt?: ViewAt | null;
  /** Empty space right of the newest bar, in bars (chart settings). */
  rightBars?: number;
  /** Bars on screen when the chart opens or is reset (chart settings). */
  startBars?: number;
  /** Decimals shown on the scale and in the legend (chart settings); the bars keep the market's digits. */
  precision?: number;
  /** Changes whenever the customer's chart colours change, so the canvas repaints with them. */
  paintKey?: string;
  /** Parts of the legend to show (chart settings, status line). */
  legendShow?: { title: boolean; ohlc: boolean; change: boolean; studies: boolean };
  /** A large faint symbol name behind the bars. */
  watermark?: boolean;
  /** The floating toolbar of the selected drawing. */
  shapeBar?: (s: Shape) => ReactNode;
  indicators?: readonly IndicatorId[];
  /** Built-in studies with their own inputs and colours (terminal); `indicators` is the home page's simple list. */
  studyList?: readonly Study[];
  onStudy?: (id: string, action: 'hide' | 'settings' | 'remove') => void;
  /** `raw` is already in `tf` bars (the home page asks the server for each frame). */
  grouped?: boolean;
  /** Draw the source's volume under the candles. */
  volume?: boolean;
  /** 'always': the wheel zooms. 'ctrl': only with Ctrl/⌘ held, so the wheel still scrolls the page. */
  wheel?: 'always' | 'ctrl';
  variant?: 'terminal';
  /** Closed-market spans [from, to) in ms (terminal). */
  closed?: readonly (readonly [number, number])[];
  /** Economic-calendar events for this market (terminal). */
  events?: readonly ChartEvent[];
  grid?: boolean; askLine?: boolean; countdown?: boolean; magnet?: boolean; sticker?: string; chartIcon?: ChartIcon; drawDefaults?: TemplateStore['def']; autoDrawTick?: number; utc?: boolean;
  /** Weak: snap when near a bar's open/high/low/close; strong: always. Snap to indicators adds the price studies' values. */
  magnetMode?: MagnetMode; snapInd?: boolean;
  /** How the pointer looks and acts while no drawing tool is chosen (terminal). */
  cursor?: Cursor;
  icon?: ReactNode;
  /** A one-off tool (ruler, zoom area) finished: the parent goes back to the crosshair. */
  onToolDone?: () => void;
  onSettings?: () => void; settingsLabel?: string;
  compare?: readonly CompareSeries[]; studies?: readonly ChartStudy[]; scaleOpts?: ScaleOptions; hideSeries?: boolean; seriesOnTop?: boolean;
  /** Where position / order line labels sit. */
  labelSide?: 'left' | 'right';
  /** Extra controls after the title in the legend (the ••• menu). */
  legendExtra?: ReactNode;
  /** Click on the symbol name in the legend (symbol search) and on the frame (change interval). */
  onTitle?: () => void; onFrame?: () => void;
  /** Replaces the corner gear (the price scale menu). */
  corner?: ReactNode;
  /** The + on the price scale at the crosshair price was pressed (price in real units). */
  onPlus?: (price: number, x: number, y: number) => void;
  onShowSeries?: () => void; onRemoveStudy?: (id: string) => void; onRemoveCompare?: (symbol: string) => void;
  /** The view came near the oldest loaded bar: load older history (the parent knows whether there is more). */
  onNeedOlder?: () => void;
  /** Bar replay "select bar": a click on the chart picks the bar under the pointer (its time); drawing is off meanwhile. */
  pickBar?: ((t: number) => void) | null;
  /** Older history is loading (a small note at the left edge). */
  olderBusy?: boolean;
}) {
  const { t, locale } = useUI();
  const term = variant === 'terminal';
  const AXIS_W = 78, AXIS_H = term ? 32 : 24;
  const so = term ? scaleOpts : DEFAULT_SCALE;
  const AX = so.left ? AXIS_W : 0; // the price scale on the left moves the plot right
  const [frozen, setFrozen] = useState<{ lo: number; hi: number } | null>(null);
  // A price range the customer set by dragging the chart up/down or zooming the price scale; auto-fit is off until a
  // reset (Alt+R, the reset button, a double-click on the price scale) or a new symbol, frame or scale mode.
  const [manual, setManual] = useState<{ lo: number; hi: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [count, setCount] = useState(() => Math.max(MIN_BARS, Math.min(MAX_BARS, startBars)));
  // A new "bars on open" setting applies at once.
  useEffect(() => { setCount(Math.max(MIN_BARS, Math.min(MAX_BARS, startBars))); }, [startBars]);
  const [back, setBack] = useState(0); // bars scrolled back from the latest (fractional: dragging moves by the pixel)
  const cv = useRef<HTMLCanvasElement>(null);
  const countRef = useRef(count);
  useEffect(() => { countRef.current = count; }, [count]);
  const probe = useRef<SVGGElement>(null);
  const clipId = `htc${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const [hover, setHoverNow] = useState<{ x: number; y: number } | null>(null);
  // The crosshair follows the pointer once per screen frame, however many pointer events arrive in it.
  const hoverNext = useRef<{ x: number; y: number } | null>(null);
  const hoverRaf = useRef<number | null>(null);
  const setHover = (h: { x: number; y: number } | null) => {
    hoverNext.current = h;
    if (h === null) { if (hoverRaf.current !== null) { window.cancelAnimationFrame(hoverRaf.current); hoverRaf.current = null; } setHoverNow(null); return; }
    if (hoverRaf.current !== null) return;
    hoverRaf.current = window.requestAnimationFrame(() => { hoverRaf.current = null; setHoverNow(hoverNext.current); });
  };
  useEffect(() => () => { if (hoverRaf.current !== null) window.cancelAnimationFrame(hoverRaf.current); }, []);
  /** Demonstration cursor: the pointer's recent path, fading out (screen points with the time they were made). */
  const [trail, setTrail] = useState<{ x: number; y: number; at: number }[]>([]);
  /** Magic cursor: the drawing nearest the pointer (it is picked on a press even when the press misses its line). */
  const [nearId, setNearId] = useState<string | null>(null);
  // The trail fades: old points drop off on each animation frame while any are left.
  const trailOn = trail.length > 0;
  useEffect(() => {
    if (!trailOn) return;
    let id = 0;
    const step = () => { const now = performance.now(); setTrail((tr) => { const k = tr.findIndex((q) => now - q.at < TRAIL_MS); return k < 0 ? [] : k ? tr.slice(k) : [...tr]; }); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [trailOn]);
  useEffect(() => { if (cursor !== 'demo') setTrail([]); if (cursor !== 'magic') setNearId(null); }, [cursor]);
  const [fontFamily, setFontFamily] = useState('sans-serif');
  const busId = useId();
  const [otherT, setOtherT] = useState<number | null>(null);
  useEffect(() => (crossBus ? crossBus.on((t, from) => { if (from !== busId) setOtherT(t); }) : undefined), [crossBus, busId]);
  const [draft, setDraft] = useState<Pt[]>([]);
  const [brush, setBrush] = useState<Pt[] | null>(null);
  const [ruler, setRuler] = useState<{ a: Pt; b: Pt; done: boolean } | null>(null);
  const [band, setBand] = useState<{ x1: number; x2: number } | null>(null);
  // Image tool: pictures from this device, redrawn small and kept in this browser only (never uploaded).
  const [images, setImages] = useState<Record<string, string>>({});
  useEffect(() => { try { const v: unknown = JSON.parse(localStorage.getItem(IMG_KEY) ?? '{}'); if (isImageStore(v)) setImages(v); } catch { /* none kept */ } }, []);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const picking = useRef<Pt[] | null>(null);
  const [imgErr, setImgErr] = useState<string | null>(null);
  useEffect(() => { if (!imgErr) return; const id = window.setTimeout(() => setImgErr(null), 4000); return () => window.clearTimeout(id); }, [imgErr]);
  const onPicture = (file: File | undefined) => {
    const pts = picking.current; picking.current = null;
    if (!file || !pts) return;
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type) || file.size > IMAGE_FILE_MAX) { setImgErr(t('tm.img.bad')); return; }
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onerror = () => { URL.revokeObjectURL(url); setImgErr(t('tm.img.bad')); };
    im.onload = () => {
      URL.revokeObjectURL(url);
      const { w, h } = fitSize(im.naturalWidth, im.naturalHeight);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d');
      if (!g || !w) { setImgErr(t('tm.img.bad')); return; }
      g.drawImage(im, 0, 0, w, h);
      let data = cv.toDataURL('image/webp', 0.82);
      if (!isImageData(data)) data = cv.toDataURL('image/jpeg', 0.7);
      if (!isImageData(data)) { setImgErr(t('tm.img.bad')); return; }
      const id = `pic-${newId ? newId() : Date.now().toString(36)}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
      // Pictures no saved drawing uses any more are dropped first.
      let raw = '';
      try { raw = localStorage.getItem('ht_draw') ?? ''; } catch { /* nothing saved */ }
      const used = new Set([...Object.keys(images).filter((k) => raw.includes(k)), ...shapes.flatMap((x) => (x.img ? [x.img] : []))]);
      const next = { ...keepUsed(images, used), [id]: data };
      if (Object.keys(next).length > IMAGES_MAX) { setImgErr(t('tm.img.full')); return; }
      try { localStorage.setItem(IMG_KEY, JSON.stringify(next)); } catch { setImgErr(t('tm.img.full')); return; }
      setImages(next);
      commit('image', pts, { img: id });
    };
    im.src = url;
  };
  const [typing, setTyping] = useState<{ x: number; y: number; kind: ShapeKind; pts: Pt[]; text: string; at?: { x: number; y: number } } | null>(null);
  // A drawing being moved or reshaped: drawn from `cur` until the pointer is let go, then saved once.
  // Ctrl/Shift + click adds drawings to the selection: they move, copy and delete together.
  const [multi, setMulti] = useState<string[]>([]);
  useEffect(() => { if (!selected) setMulti([]); }, [selected]);
  useEffect(() => { setMulti([]); }, [symbol]);
  const [edit, setEdit] = useState<{ id: string; idx: number | null; x0: number; y0: number; orig: Shape; cur: Shape } | null>(null);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const [vlock, setVlock] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const drag = useRef<{ x: number; y: number; back: number; range: { lo: number; hi: number } | null; vertical: boolean } | null>(null);
  // Pan and zoom changes wait for the next animation frame: many pointer or wheel events in one frame make one render.
  const rafId = useRef<number | null>(null);
  const rafFn = useRef<(() => void) | null>(null);
  const frame = (fn: () => void) => {
    rafFn.current = fn;
    if (rafId.current !== null) return;
    rafId.current = window.requestAnimationFrame(() => { rafId.current = null; const f = rafFn.current; rafFn.current = null; f?.(); });
  };
  useEffect(() => () => { if (rafId.current !== null) window.cancelAnimationFrame(rafId.current); }, []);
  // What the wheel handler needs from the latest render (it is attached once).
  const scaleNow = useRef<{ lo: number; hi: number } | null>(null);
  const geo = useRef({ n: 0, plotW: 0, rb: 3, endF: 0, count: 80, back: 0, AX: 0, top: TOP, H: 1, scale: null as { lo: number; hi: number } | null, invert: false });
  const touches = useRef(new Map<number, number>()); // pointer id → x
  const pinch = useRef<{ dist: number; count: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The axis font as the stylesheet sets it, so measured label widths match what is drawn.
  useEffect(() => {
    const a = box.current?.querySelector('.ht-axis');
    const f = a ? getComputedStyle(a).fontFamily : '';
    if (f && f !== fontFamily) setFontFamily(f);
  }, [size.w, fontFamily]);
  useEffect(() => { setBack(0); setDraft([]); setRuler(null); setTyping(null); setEdit(null); }, [symbol, tf]);
  useEffect(() => { setDraft([]); setBrush(null); setBand(null); setTyping(null); if (tool !== 'measure') setRuler(null); }, [tool]);
  // Countdown to the bar's close: one tick a second, only while it is shown.
  useEffect(() => {
    if (!term || !countdown) return;
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [term, countdown]);
  // Esc drops a half-made drawing (or the selection); Enter or a double-click finishes a polyline or path; Delete
  // removes the selected drawing unless it is locked. Keys typed into a field are left alone.
  const keyState = useRef({ tool, draft, selected, shapes, lockAll, onToolDone, multi, symbol, tfMs: tf * 60_000, newId });
  useEffect(() => { keyState.current = { tool, draft, selected, shapes, lockAll, onToolDone, multi, symbol, tfMs: tf * 60_000, newId }; });
  useEffect(() => {
    if (!term) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const k = keyState.current;
      if (e.key === 'Escape') { setDraft([]); setBrush(null); setBand(null); setRuler(null); setEdit(null); if (!k.draft.length) { onSelect?.(null); if (k.tool !== 'cross') k.onToolDone?.(); } }
      if (e.key === 'Enter' && isShapeKind(k.tool) && toolDef(k.tool).points === 'multi' && k.draft.length >= 2) { commitRef.current(k.tool, k.draft); setDraft([]); }
      const picked = k.selected ? [k.selected, ...k.multi.filter((id) => id !== k.selected)] : [];
      if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length && onShapes) {
        const gone = new Set(k.lockAll ? [] : k.shapes.filter((x) => picked.includes(x.id) && !x.locked).map((x) => x.id));
        if (gone.size) { e.preventDefault(); onShapes(k.shapes.filter((x) => !gone.has(x.id))); onSelect?.(null); }
      }
      // Ctrl + C / Ctrl + V: copy the selected drawings and paste them here or on another market (kept in this browser).
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyC' && picked.length) {
        const list = k.shapes.filter((x) => picked.includes(x.id)).slice(0, CLIP_MAX);
        if (window.getSelection()?.toString()) return; // copying page text: leave it alone
        try { localStorage.setItem(CLIP_KEY, JSON.stringify({ sym: k.symbol, shapes: list })); e.preventDefault(); } catch { /* storage full: nothing copied */ }
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyV' && onShapes && k.newId) {
        let clip: unknown;
        try { clip = JSON.parse(localStorage.getItem(CLIP_KEY) ?? 'null'); } catch { clip = null; }
        if (!isDrawingClip(clip)) return;
        const ids = k.newId;
        const add = pasteShapes(clip, k.symbol, k.shapes.length, () => ids(), k.tfMs);
        if (!add.length) return;
        e.preventDefault();
        onShapes([...k.shapes, ...add]);
        onSelect?.(add[0]!.id);
        setMulti(add.slice(1).map((x) => x.id));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [term, onShapes, onSelect]);
  // Wheel zoom with a real (non-passive) listener, so it can keep the page from scrolling under the chart.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (wheel === 'ctrl' && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const g = geo.current;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left - g.AX, yy = e.clientY - r.top;
      const f = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))));
      // Over the price scale: zoom the prices around the pointer (auto-fit stays off until a reset).
      if ((x > g.plotW || x < 0) && g.scale && !(Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
        const sc = g.scale, ratio = (yy - g.top) / (g.H || 1);
        const at = sc.lo + (g.invert ? ratio : 1 - ratio) * (sc.hi - sc.lo);
        frame(() => setManual({ lo: at - (at - sc.lo) * f, hi: at + (sc.hi - at) * f }));
        return;
      }
      // Sideways (trackpad, Shift+wheel) scrolls through time; up/down zooms around the bar under the pointer.
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (Math.abs(dx) > Math.abs(e.deltaY) || e.shiftKey) {
        const w = g.plotW || 1;
        frame(() => setBack((b) => Math.max(-Math.max(0, g.count - 3), Math.min(Math.max(0, g.n - 5), b + (dx / w) * g.count))));
        return;
      }
      const c2 = Math.max(MIN_BARS, Math.min(MAX_BARS, g.count * f));
      const px = Math.max(0, Math.min(g.plotW, x));
      const slot1 = g.plotW / Math.max(g.count, 1), slot2 = g.plotW / Math.max(c2, 1);
      const fi = g.endF - 1 - (g.plotW - slot1 * g.rb - px) / (slot1 || 1);
      const endF2 = fi + 1 + (g.plotW - slot2 * g.rb - px) / (slot2 || 1);
      const b2 = Math.max(-Math.max(0, c2 - 3), Math.min(Math.max(0, g.n - 5), g.n - endF2));
      frame(() => { setCount(c2); setBack(b2); });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [wheel]);

  const k = 10 ** digits;
  const pd = precision ?? digits;
  const timeBars = useMemo(
    () => (grouped ? raw : groupBars(raw, tf)).map((b) => ({ t: b.t, o: b.o / k, h: b.h / k, l: b.l / k, c: b.c / k, v: b.v ?? 0 })),
    [raw, tf, k, grouped],
  );
  // The chart type's own bars (Heikin Ashi, or bricks built from price moves); the others draw the bars as they are.
  const typed = useMemo(() => typeBars(type, timeBars, 1 / k, boxProp), [type, timeBars, k, boxProp]);
  const bars = typed.bars;
  // AI button: each press (a new tick) redraws the auto support/resistance and trend lines from the real bars,
  // replacing the ones it drew before (named "AI ..."); the customer's own drawings are left alone.
  const autoRef = useRef({ bars, shapes, onShapes, newId, lockAll });
  useEffect(() => { autoRef.current = { bars, shapes, onShapes, newId, lockAll }; });
  const seenTick = useRef(autoDrawTick); // a chart opened later does not redraw for an old press
  useEffect(() => {
    if (autoDrawTick === seenTick.current) return;
    seenTick.current = autoDrawTick;
    const k = autoRef.current;
    if (!k.onShapes || !k.newId || k.lockAll) return;
    const lines = autoDraw(k.bars);
    if (!lines.length) { setImgErr(t('tm.ai.none')); return; }
    const ids = k.newId;
    const kept = k.shapes.filter((x) => !(x.name?.startsWith(AUTO_PREFIX) && !x.locked));
    const col = { support: '#089981', resistance: '#F23645', up: '#089981', down: '#F23645' } as const;
    const made = lines.map((l) => newShape(l.kind, l.pts, ids(), {
      color: col[l.role], width: 1, dash: l.kind === 'trend' ? 'dashed' : 'solid',
      name: `${AUTO_PREFIX}${t(`tm.ai.${l.role}`)}${l.kind === 'hray' ? ` (${l.touches})` : ''}`.slice(0, 40),
      ...(l.kind === 'trend' ? { extR: true } : {}),
    })).filter(isShape);
    k.onShapes([...kept, ...made].slice(-SHAPES_PER_SYMBOL));
  }, [autoDrawTick, t]);
  const brick = BRICK_TYPES.includes(type);
  const plotW = Math.max(0, size.w - AXIS_W), plotH = Math.max(0, size.h - AXIS_H);
  const axT = so.left ? -AXIS_W + 8 : plotW + 8, axR = so.left ? -AXIS_W + 1 : plotW + 1, axL = so.left ? 0 : plotW;
  const n = bars.length;
  // Panning: back into history until 5 bars are left, forward into empty future space until 3 bars are left.
  const maxBack = Math.max(0, n - 5);
  const minBack = -Math.max(0, count - 3);
  const clampBack = (b: number, c = count) => Math.max(-Math.max(0, c - 3), Math.min(maxBack, b));
  // Axis drag (TradingView-style scaling): pointer capture, so the drag keeps working outside the scale.
  const axisDrag = useRef<{ kind: 'price' | 'time'; id: number; x: number; y: number; moved: boolean; range: { lo: number; hi: number } | null; count: number; back: number } | null>(null);
  const axisDown = (e: RPointerEvent<SVGRectElement>, kind: 'price' | 'time') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    axisDrag.current = { kind, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, range: scaleNow.current ? { ...scaleNow.current } : null, count, back: Math.max(minBack, Math.min(back, maxBack)) };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const axisMove = (e: RPointerEvent<SVGRectElement>) => {
    const d = axisDrag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === 'price' && d.range) {
      // Down squeezes the prices (wider range), up stretches them; around the middle of the range.
      const r = scalePrice(d.range, dy);
      if (r) frame(() => setManual(r));
    } else if (d.kind === 'time') {
      // Right stretches the bars (fewer on screen), left squeezes them (more); the newest bar keeps its place.
      const c2 = scaleTime(d.count, dx, MIN_BARS, MAX_BARS);
      frame(() => { setCount(c2); setBack(clampBack(d.back, c2)); });
    }
  };
  const axisUp = (e: RPointerEvent<SVGRectElement>) => {
    const d = axisDrag.current;
    if (!d || d.id !== e.pointerId) return;
    axisDrag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d.moved && d.kind === 'time' && e.type === 'pointerup') onTimeMenu?.({ x: e.clientX, y: e.clientY }, acts);
  };
  const b0 = Math.max(minBack, Math.min(back, maxBack));
  // endF: the place (fractional) just right of the newest bar on screen. start/end: the bars on screen (end exclusive).
  const endF = n - b0;
  const end = Math.min(n, Math.ceil(endF));
  const start = Math.max(0, Math.floor(endF - count) - 1);
  const view = useMemo(() => bars.slice(start, end), [bars, start, end]);
  // New bars on the right keep a scrolled-back view where it is; the newest view follows them.
  const lastT = useRef<{ t: number; n: number } | null>(null);
  useEffect(() => {
    const prev = lastT.current;
    const tl = bars[n - 1]?.t ?? 0;
    lastT.current = { t: tl, n };
    if (!prev || !n || tl <= prev.t) return;
    let added = 0;
    for (let i = n - 1; i >= 0 && bars[i]!.t > prev.t; i--) added++;
    if (added && added < n) setBack((b) => (b > 0 ? b + added : b));
  }, [bars, n]);
  // Near the oldest loaded bar: ask for older history.
  useEffect(() => { if (onNeedOlder && n > 0 && start < OLDER_AT && !olderBusy) onNeedOlder(); }, [start, n, onNeedOlder, olderBusy]);
  // Indicators over all bars (so a line has its full history), shown for the visible ones.
  const on = (id: IndicatorId) => indicators.includes(id);
  const ind = useMemo(() => {
    const c = bars.map((b) => b.c);
    return {
      ma: on('ma') ? sma(c, IND.ma) : null, ema: on('ema') ? ema(c, IND.ema) : null, bb: on('bb') ? bollinger(c, IND.bb.n, IND.bb.k) : null,
      rsi: on('rsi') ? rsi(c, IND.rsi) : null, macd: on('macd') ? macd(c, IND.macd.fast, IND.macd.slow, IND.macd.signal) : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, indicators.join(',')]);
  const osc = (['rsi', 'macd'] as const).filter((id) => ind[id]);
  // Built-in studies (terminal): worked out over all bars; hidden ones are skipped.
  const studyKey = JSON.stringify(studyList ?? []);
  const calc = useMemo(() => (studyList ?? []).filter((st) => !st.hidden).map((st) => ({ st, d: studyDef(st.type), ...computeStudy(st, bars, tf) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bars, studyKey, tf]);
  const subs = calc.filter((c) => c.d.pane === 'sub');
  const panes = osc.length + subs.length;
  const paneH = panes ? Math.max(56, Math.min(Math.round(plotH * 0.2), Math.round((plotH * 0.45) / panes))) : 0;
  const priceBottom = plotH - paneH * panes;
  const slot = plotW / Math.max(count, 1);
  const tfMs = tf * 60_000;
  // x of a bar by its place in the list: the newest visible bar sits one and a half slots from the right edge.
  const rb = Math.max(0, Math.min(100, rightBars));
  const xOfI = (i: number) => plotW - slot * rb - (endF - 1 - i) * slot;
  /** A time as a (fractional) bar place: between two bars it is shared out; past either end it steps by the frame. */
  const iOfT = (time: number) => {
    if (!n) return 0;
    if (time >= bars[n - 1]!.t) return n - 1 + (time - bars[n - 1]!.t) / tfMs;
    if (time <= bars[0]!.t) return (time - bars[0]!.t) / tfMs;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bars[mid]!.t <= time) lo = mid; else hi = mid; }
    return lo + (time - bars[lo]!.t) / (bars[hi]!.t - bars[lo]!.t);
  };
  const tOfI = (fi: number) => {
    if (!n) return Date.now();
    if (fi >= n - 1) return bars[n - 1]!.t + (fi - (n - 1)) * tfMs;
    if (fi <= 0) return bars[0]!.t + fi * tfMs;
    const lo = Math.floor(fi), hi = lo + 1;
    return bars[lo]!.t + (fi - lo) * (bars[hi]!.t - bars[lo]!.t);
  };
  const xOfT = (time: number) => xOfI(iOfT(time));
  const iOfX = (x: number) => endF - 1 - (plotW - slot * rb - x) / slot;
  geo.current = { n, plotW, rb, endF, count, back: b0, AX, top: TOP, H: priceBottom - TOP - 8, scale: null, invert: so.invert };
  const tOfX = (x: number) => tOfI(iOfX(x));

  const cur = bid !== null ? bid / k : null;
  // Scale modes: prices are drawn on a transformed axis (log, or percent / indexed from the first bar on screen).
  const baseP = view[0]?.c ?? cur ?? 1;
  const T = useMemo(() => {
    const m = so.mode;
    if (m === 'log') return { f: (p: number) => Math.log(Math.max(p, 1e-12)), g: (v: number) => Math.exp(v) };
    return { f: (p: number) => p, g: (v: number) => v };
  }, [so.mode]);
  // Compare lines: each other market rescaled so its first close on screen sits on this market's first close.
  const cmp = useMemo(() => {
    if (!term || !compare.length || !view.length) return [];
    return compare.map((cs) => {
      const at = (time: number) => { let lo = 0, hi = cs.bars.length - 1, best = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (cs.bars[mid]!.t <= time) { best = mid; lo = mid + 1; } else hi = mid - 1; } return best >= 0 ? cs.bars[best]!.c : null; };
      const first = view.map((b) => at(b.t)).find((v) => v !== null && v > 0) ?? null;
      const f = first ? baseP / first : null;
      return { ...cs, vals: view.map((b) => { const v = at(b.t); return v !== null && f ? v * f : null; }), last: cs.bars[cs.bars.length - 1]?.c ?? null };
    });
  }, [term, compare, view, baseP]);
  // Helogen Scripts run over all bars; only the visible part is drawn.
  const scriptOut = useMemo(() => studies.map((st) => {
    const r = runScript(st.prog, bars);
    return r.ok ? { st, out: r.out as ScriptOut, err: null } : { st, out: null, err: `${t('tm.code.line', { n: String(r.error.line) })}: ${r.error.msg}` };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [studies, bars]);
  const scaleRaw = useMemo(() => {
    const vals: number[] = [];
    for (const b of view) vals.push(b.h, b.l);
    if (cur !== null) vals.push(cur);
    if (!so.priceOnly) {
      for (const sr of [ind.ma, ind.ema, ind.bb?.upper, ind.bb?.lower]) if (sr) for (let i = start; i < end; i++) if (sr[i] !== null && sr[i] !== undefined) vals.push(sr[i]!);
      for (const c of cmp) for (const v of c.vals) if (v !== null) vals.push(v);
      for (const c of calc) if (c.d.pane === 'price' && c.d.cat !== 'levels') c.out.forEach((sr, j) => {
        if (c.st.off.includes(j)) return;
        const sh = c.shift[j] ?? 0;
        for (let i = start - sh; i < end - sh; i++) { const v = sr[i]; if (v !== null && v !== undefined) vals.push(v); }
      });
      for (const so2 of scriptOut) if (so2.out?.overlay) for (const pl of so2.out.plots) for (let i = start; i < end; i++) { const v = pl.values[i - (bars.length - pl.values.length)]; if (v !== null && v !== undefined) vals.push(v); }
    }
    if (!vals.length) return null;
    let lo = Infinity, hi = -Infinity;
    for (const v of vals) { if (so.mode === 'log' && !(v > 0)) continue; const f = T.f(v); if (f < lo) lo = f; if (f > hi) hi = f; }
    if (!Number.isFinite(lo)) return null;
    const pad = (hi - lo || Math.abs(hi) * 0.002 || 1) * 0.1;
    lo -= pad; hi += pad;
    return { lo, hi };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cur, ind, calc, start, end, cmp, scriptOut, so.priceOnly, so.mode, T]);
  // Auto off keeps the range it had; "lock price to bar ratio" keeps the height of the range and follows the middle.
  useEffect(() => { if (so.auto && !so.lockRatio) setFrozen(null); else if (!frozen && scaleRaw) setFrozen(scaleRaw); }, [so.auto, so.lockRatio, scaleRaw, frozen]);
  useEffect(() => { setFrozen(null); setManual(null); }, [symbol, so.mode]);
  useEffect(() => { setManual(null); }, [tf]);
  const scale = useMemo(() => (!scaleRaw ? null : manual ? manual : !frozen ? scaleRaw : so.lockRatio && so.auto
    ? { lo: (scaleRaw.lo + scaleRaw.hi) / 2 - (frozen.hi - frozen.lo) / 2, hi: (scaleRaw.lo + scaleRaw.hi) / 2 + (frozen.hi - frozen.lo) / 2 } : frozen), [scaleRaw, frozen, manual, so.lockRatio, so.auto]);
  const H = priceBottom - TOP - 8;
  geo.current.scale = scale;
  scaleNow.current = scale;
  const y = (p: number) => {
    if (!scale) return 0;
    const r = (T.f(p) - scale.lo) / (scale.hi - scale.lo || 1);
    return TOP + H * (so.invert ? r : 1 - r);
  };
  const pOfY = (py: number) => {
    if (!scale) return 0;
    const r = (py - TOP) / (H || 1);
    return T.g(scale.lo + (so.invert ? r : 1 - r) * (scale.hi - scale.lo));
  };
  const pxPerPrice = scale && cur ? Math.abs(y(cur) - y(cur * 1.001)) / (cur * 0.001 || 1) : scale ? H / (scale.hi - scale.lo || 1) : 0;
  /** Text on the price scale for a price, in the chosen mode. */
  const axisText = (p: number) => so.mode === 'percent' ? `${((p / baseP - 1) * 100).toFixed(2)}%` : so.mode === 'indexed' ? (100 * p / baseP).toFixed(2) : p.toFixed(pd);
  /** Points of an indicator series over the visible bars, in a strip mapped by `ys`. */
  const pts = (sr: readonly (number | null)[] | null | undefined, ys: (v: number) => number) => {
    if (!sr) return '';
    const out: string[] = [];
    for (let i = start; i < end; i++) { const v = sr[i]; if (v !== null && v !== undefined) out.push(`${xOfI(i)},${ys(v)}`); }
    return out.join(' ');
  };
  /** SVG path of a study output over the visible bars (gaps where it has no value); `sh` draws it ahead or back. */
  const studyPath = (sr: Series, sh: number, ys: (v: number) => number, step = false) => {
    let d = '', pen = false, prev: number | null = null;
    for (let i = Math.max(0, start - sh - 1); i < Math.min(sr.length, end - sh + 1); i++) {
      const v = sr[i];
      if (v === null || v === undefined) { pen = false; prev = null; continue; }
      const x = xOfI(i + sh), yy = ys(v);
      if (step) { if (!pen || v !== prev) d += `M${x - slot / 2},${yy}`; d += `H${x + slot / 2}`; }
      else d += `${pen ? 'L' : 'M'}${x},${yy}`;
      pen = true; prev = v;
    }
    return d;
  };
  /** Area between two outputs (bands, the Ichimoku cloud). */
  const studyFill = (a: Series, b: Series, sh: number, ys: (v: number) => number) => {
    const top: string[] = [], bot: string[] = [];
    for (let i = Math.max(0, start - sh - 1); i < Math.min(a.length, end - sh + 1); i++) {
      if (a[i] === null || a[i] === undefined || b[i] === null || b[i] === undefined) continue;
      top.push(`${xOfI(i + sh)},${ys(a[i]!)}`); bot.unshift(`${xOfI(i + sh)},${ys(b[i]!)}`);
    }
    return top.length > 1 ? `M${top.join('L')}L${bot.join('L')}Z` : '';
  };
  const fmt = (p: number) => p.toFixed(pd);
  const zone = zoneProp && zoneProp !== 'local' ? zoneProp : utc ? 'UTC' : undefined;
  const timeText = (ms: number, full = false) => {
    const d = new Date(ms);
    if (tf >= 10_080) return dateFmt(locale, zone, 'my').format(d);
    if (tf >= 1_440) return dateFmt(locale, zone, 'md').format(d);
    return dateFmt(locale, zone, full ? 'mdhm' : 'hm').format(d);
  };

  const showVol = volume && view.some((b) => b.v > 0);
  const local = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const el = e.currentTarget as SVGElement;
    const r = (el.ownerSVGElement ?? (el as SVGSVGElement)).getBoundingClientRect();
    return { x: e.clientX - r.left - AX, y: e.clientY - r.top };
  };
  /** A point under the pointer in price and time; the magnet pulls it to the bar's open/high/low/close. */
  const at = (x: number, py: number): Pt => {
    const p = { t: tOfX(x), p: pOfY(py) };
    if ((!magnet && !snapInd) || !view.length) return p;
    const j = Math.max(0, Math.min(view.length - 1, Math.round(iOfX(x)) - start));
    const extra: number[] = [];
    if (snapInd) for (const c of calc) if (c.d.pane === 'price') c.out.forEach((sr, k) => { if (c.st.off.includes(k)) return; const v = sr[start + j - (c.shift[k] ?? 0)]; if (v !== null && v !== undefined) extra.push(v); });
    return snap(p, magnet ? view[j] ?? null : null, pxPerPrice, magnet && magnetMode === 'strong' ? Infinity : 24, extra);
  };
  const canDraw = Boolean(term && onShapes && newId);
  /** A finished drawing: added, selected, and (unless "keep drawing" is on) back to the pointer. */
  const commit = (kind: ShapeKind, pts: Pt[], extra: Partial<Shape> = {}) => {
    if (!onShapes || !newId) return;
    const made = newShape(kind, pts, newId(), kind === 'emoji' ? { emoji: sticker, ...extra } : kind === 'icon' ? { icon: chartIcon, ...extra } : extra);
    // The look saved as this tool's default (Template → Save as default), when it still fits.
    const look = drawDefaults?.[kind];
    const sh = look ? applyStyle(made, look) : made;
    onShapes([...shapes, sh]);
    onSelect?.(sh.id);
    if (!keepDrawing) onToolDone?.();
  };
  const commitRef = useRef(commit);
  useEffect(() => { commitRef.current = commit; });
  /** Text tools ask for their words first, in a small box where the text will go. */
  const placeOrType = (kind: ShapeKind, pts: Pt[], x: number, py: number) => {
    if (isTextTool(kind)) { setTyping({ x, y: py, kind, pts, text: '', ...(kind === 'anchored' ? { at: { x: Math.max(0, Math.min(1, x / (plotW || 1))), y: Math.max(0, Math.min(1, py / (priceBottom || 1))) } } : {}) }); return; }
    if (kind === 'image') { picking.current = pts; fileRef.current?.click(); return; }
    const def = toolDef(kind);
    if (typeof def.points === 'number' && def.stores && def.stores !== pts.length) { commit(kind, expandPoints(kind, pts, tfMs, scale ? scale.hi - scale.lo : 0)); return; }
    commit(kind, pts);
  };
  /** The drawing nearest to a screen point (within 24 px), measured to its points and the lines between them. */
  const nearestShape = (px: number, py: number): Shape | null => {
    let best: Shape | null = null, bd = 24;
    for (const sh of shown) {
      const hs = handlesOf(sh, sctx);
      let d = Infinity;
      if (sh.kind === 'hline' || sh.kind === 'hray') d = Math.abs(py - hs[0]![1]);
      else if (sh.kind === 'vline') d = Math.abs(px - hs[0]![0]);
      else if (sh.kind === 'crossline') d = Math.min(Math.abs(py - hs[0]![1]), Math.abs(px - hs[0]![0]));
      else hs.forEach((h, i) => {
        d = Math.min(d, Math.hypot(px - h[0], py - h[1]));
        const g = hs[i + 1];
        if (g) { const vx = g[0] - h[0], vy = g[1] - h[1], L = vx * vx + vy * vy; const u = L ? Math.max(0, Math.min(1, ((px - h[0]) * vx + (py - h[1]) * vy) / L)) : 0; d = Math.min(d, Math.hypot(px - h[0] - u * vx, py - h[1] - u * vy)); }
      });
      if (d < bd) { bd = d; best = sh; }
    }
    return best;
  };
  const onDown = (e: RPointerEvent<SVGRectElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return; // right button: the menu, not a drawing
    const p = local(e);
    if (pickBar) {
      const i = Math.max(0, Math.min(bars.length - 1, Math.round(iOfX(p.x))));
      const b = bars[i];
      if (b) pickBar(b.t);
      return;
    }
    touches.current.set(e.pointerId, e.clientX);
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      pinch.current = { dist: Math.max(10, Math.abs(a! - b!)), count };
      drag.current = null;
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (tool !== 'cross' && p.y >= priceBottom) return; // drawings belong to the price, not the RSI / MACD strip
    const pt = at(p.x, p.y);
    if (isShapeKind(tool) && canDraw) {
      e.preventDefault(); // keeps focus where it is (the text box of a note opens on this press)
      const need = toolDef(tool).points;
      if (need === 'free') { setBrush([pt]); e.currentTarget.setPointerCapture(e.pointerId); return; }
      const next = [...draft, pt];
      if (need === 'multi') { setDraft(next); return; }
      if (next.length >= need) { setDraft([]); placeOrType(tool, next, p.x, p.y); return; }
      setDraft(next);
      // Two-point tools can also be dragged: press, pull, let go.
      if (need === 2 && next.length === 1) { downAt.current = { x: p.x, y: p.y }; e.currentTarget.setPointerCapture(e.pointerId); }
      return;
    }
    switch (tool) {
      case 'measure': setRuler({ a: pt, b: pt, done: false }); e.currentTarget.setPointerCapture(e.pointerId); return;
      case 'zoom': setBand({ x1: p.x, x2: p.x }); e.currentTarget.setPointerCapture(e.pointerId); return;
      default:
        if (cursor === 'magic' && onShapes) { const sh = nearestShape(p.x, p.y); if (sh) { startEdit(e, sh, null); return; } }
        if (cursor === 'demo') setTrail((tr) => [...tr, { x: p.x, y: p.y, at: performance.now() }]);
        onSelect?.(null);
        drag.current = { x: e.clientX, y: e.clientY, back: b0, range: scale ? { ...scale } : null, vertical: !!manual };
        e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  /** Moves a drawing (or one of its points) with the pointer: time by bars, price by pixels, so any scale works. */
  const shaped = (s: Shape, idx: number | null, x0: number, y0: number, x: number, py: number): Shape => {
    if (s.kind === 'anchored' && s.at) return { ...s, at: { x: Math.max(0, Math.min(1, s.at.x + (x - x0) / (plotW || 1))), y: Math.max(0, Math.min(1, s.at.y + (py - y0) / (priceBottom || 1))) } };
    if (idx === null || s.kind === 'brush' || s.kind === 'highlighter') {
      const di = iOfX(x) - iOfX(x0), dy = py - y0;
      return { ...s, pts: s.pts.map((q) => ({ t: s.kind === 'hline' ? q.t : Math.max(1, tOfI(iOfT(q.t) + di)), p: pOfY(y(q.p) + dy) })) };
    }
    const q = at(x, py);
    // Positions: 0 entry (moves the left edge and the entry price), 1 target price, 2 stop price, 3 right edge (width).
    // The box keeps at least one bar of width and the target and stop stay on their own side of the entry.
    if ((s.kind === 'long' || s.kind === 'short') && s.pts.length === 3) {
      const [e, tg, st] = s.pts as [Pt, Pt, Pt];
      const up = s.kind === 'long' ? 1 : -1;
      const minW = tf * 60_000;
      let ne = e, nt = tg, ns = st;
      if (idx === 0) ne = { t: Math.min(q.t, tg.t - minW), p: q.p };
      else if (idx === 1) nt = { t: tg.t, p: q.p };
      else if (idx === 2) ns = { t: st.t, p: q.p };
      else if (idx === 3) { const t = Math.max(q.t, e.t + minW); nt = { t, p: tg.p }; ns = { t, p: st.p }; }
      if ((nt.p - ne.p) * up <= 0 || (ne.p - ns.p) * up <= 0) return s;
      return { ...s, pts: [ne, nt, ns] };
    }
    const pts = s.pts.map((o, i) => (i === idx ? (s.kind === 'hline' ? { t: o.t, p: q.p } : s.kind === 'vline' ? { t: q.t, p: o.p } : q) : o));
    return { ...s, pts };
  };
  /** While the body of a selected drawing is dragged, the other selected drawings move by the same time and price. */
  const groupMove = (ed: NonNullable<typeof edit>) => {
    const o = ed.orig.pts[0], c0 = ed.cur.pts[0];
    if (ed.idx !== null || !multi.length || !o || !c0 || lockAll) return (x: Shape) => x;
    const dt = c0.t - o.t, dp = c0.p - o.p;
    return (x: Shape) => (x.id !== ed.id && multi.includes(x.id) && !x.locked ? moveShape(x, dt, dp) : x);
  };
  const startEdit = (e: RPointerEvent<SVGElement>, s: Shape, idx: number | null) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    // Eraser cursor: a press on a drawing removes it (unless it is locked).
    if (tool === 'cross' && cursor === 'eraser' && onShapes) { if (!s.locked && !lockAll) { onShapes(shapes.filter((x) => x.id !== s.id)); onSelect?.(null); } return; }
    // Ctrl/Shift + click: add to (or take out of) the selection, no move.
    if ((e.ctrlKey || e.metaKey || e.shiftKey) && selected && selected !== s.id) { setMulti((m) => (m.includes(s.id) ? m.filter((x) => x !== s.id) : [...m, s.id])); return; }
    if (s.id !== selected && !multi.includes(s.id)) setMulti([]);
    onSelect?.(s.id);
    if (s.locked || lockAll || !onShapes) return;
    const p = local(e);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setEdit({ id: s.id, idx, x0: p.x, y0: p.y, orig: s, cur: s });
  };
  const onMove = (e: RPointerEvent<SVGElement>) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, e.clientX);
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      const dist = Math.max(10, Math.abs(a! - b!));
      setCount(Math.max(MIN_BARS, Math.min(MAX_BARS, Math.round(pinch.current.count * (pinch.current.dist / dist)))));
      return;
    }
    const p = local(e);
    setHover(p);
    if (tool === 'cross' && cursor === 'demo' && !edit) setTrail((tr) => { const l = tr[tr.length - 1]; return l && Math.hypot(l.x - p.x, l.y - p.y) < 3 ? tr : [...tr.slice(-80), { x: p.x, y: p.y, at: performance.now() }]; });
    if (tool === 'cross' && cursor === 'magic' && !edit && !drag.current) { const id = nearestShape(p.x, p.y)?.id ?? null; if (id !== nearId) setNearId(id); }
    if (edit) { setEdit({ ...edit, cur: shaped(edit.orig, edit.idx, edit.x0, edit.y0, p.x, p.y) }); return; }
    if (brush) {
      const last = brush[brush.length - 1]!;
      if (brush.length < BRUSH_MAX && Math.abs(xOfT(last.t) - p.x) + Math.abs(y(last.p) - p.y) >= 3) setBrush([...brush, { t: tOfX(p.x), p: pOfY(p.y) }]);
      return;
    }
    if (ruler && !ruler.done) { setRuler({ ...ruler, b: at(p.x, p.y) }); return; }
    if (band) { setBand({ ...band, x2: p.x }); return; }
    if (drag.current && slot > 0) {
      const d = drag.current;
      const moved = (e.clientX - d.x) / slot, dy = e.clientY - d.y;
      // Up/down moves the prices once the pointer has gone 6 px vertically (then auto-fit stays off).
      if (!d.vertical && Math.abs(dy) > 6 && d.range) d.vertical = true;
      const range = d.vertical && d.range ? d.range : null;
      const shift = range ? (dy / (H || 1)) * (range.hi - range.lo) * (so.invert ? -1 : 1) : 0;
      frame(() => {
        setBack(clampBack(d.back + moved));
        if (range) setManual({ lo: range.lo + shift, hi: range.hi + shift });
      });
    }
  };
  const onUp = (e: RPointerEvent<SVGElement>) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    drag.current = null;
    if (edit) {
      const changed = JSON.stringify(edit.cur) !== JSON.stringify(edit.orig);
      if (changed && onShapes) { const moved = groupMove(edit); onShapes(shapes.map((x) => (x.id === edit.id ? edit.cur : moved(x)))); }
      setEdit(null);
      return;
    }
    if (downAt.current && isShapeKind(tool) && draft.length === 1) {
      const p = local(e);
      const far = Math.hypot(p.x - downAt.current.x, p.y - downAt.current.y) > 6;
      downAt.current = null;
      if (far) { const pts = [draft[0]!, at(p.x, p.y)]; setDraft([]); placeOrType(tool, pts, p.x, p.y); }
      return;
    }
    if (brush) { if (brush.length >= 2 && isShapeKind(tool)) commit(tool, brush); setBrush(null); }
    if (ruler && !ruler.done) setRuler({ ...ruler, done: true });
    if (band) {
      const a = Math.min(band.x1, band.x2), b = Math.max(band.x1, band.x2);
      setBand(null);
      if (b - a >= 8 && slot > 0) {
        const iA = Math.max(0, Math.floor(iOfX(a))), iB = Math.min(n - 1, Math.ceil(iOfX(b)));
        const want = Math.max(MIN_BARS, Math.min(MAX_BARS, iB - iA + 2));
        setCount(want);
        setBack(clampBack(n - 1 - iB, want));
      }
      onToolDone?.();
    }
  };
  const finishText = () => {
    if (!typing) return;
    const text = cleanShapeText(typing.text);
    if (text) commit(typing.kind, typing.pts, { text, ...(typing.at ? { at: typing.at } : {}) });
    setTyping(null);
  };

  const hoverBar = hover && view.length ? view[Math.max(0, Math.min(view.length - 1, Math.round(iOfX(hover.x)) - start))] : null;
  const legend = hoverBar ?? view[view.length - 1] ?? null;
  const li = legend ? start + view.indexOf(legend) : -1;
  const atS = (sr: readonly (number | null)[] | null | undefined) => (sr && li >= 0 ? sr[li] ?? null : null);
  const indLegend: { id: IndicatorId; text: string }[] = [];
  if (ind.ma && atS(ind.ma) !== null) indLegend.push({ id: 'ma', text: `MA ${IND.ma} ${fmt(atS(ind.ma)!)}` });
  if (ind.ema && atS(ind.ema) !== null) indLegend.push({ id: 'ema', text: `EMA ${IND.ema} ${fmt(atS(ind.ema)!)}` });
  if (ind.bb && atS(ind.bb.mid) !== null) indLegend.push({ id: 'bb', text: `BB ${IND.bb.n},${IND.bb.k} ${fmt(atS(ind.bb.upper)!)} / ${fmt(atS(ind.bb.lower)!)}` });
  // Price-scale ticks: even steps of price (or of percent / index), and even steps of the log for the log scale.
  const ticks: number[] = [];
  if (scale) {
    const n0 = Math.max(3, Math.floor(priceBottom / 60));
    if (so.mode === 'log') { const st = (scale.hi - scale.lo) / n0; for (let v = scale.lo + st / 2; v <= scale.hi; v += st) ticks.push(T.g(v)); }
    else if (so.mode === 'percent' || so.mode === 'indexed') {
      const lo = T.g(scale.lo), hi = T.g(scale.hi);
      const u = so.mode === 'percent' ? (p: number) => (p / baseP - 1) * 100 : (p: number) => (100 * p) / baseP;
      const ui = so.mode === 'percent' ? (v: number) => baseP * (1 + v / 100) : (v: number) => (v * baseP) / 100;
      const a = Math.min(u(lo), u(hi)), b = Math.max(u(lo), u(hi));
      const st = niceStep(b - a, n0);
      for (let v = Math.ceil(a / st) * st; v <= b; v += st) ticks.push(ui(v));
    } else {
      // Never finer than one point: smaller steps would print the same label twice.
      const st = Math.max(niceStep(scale.hi - scale.lo, n0), 10 ** -pd);
      for (let v = Math.ceil(scale.lo / st) * st; v <= scale.hi; v += st) ticks.push(v);
    }
  }
  // Time labels: spaced by the width of the widest label (measured in the axis font) plus a gap, so two labels never
  // touch at any zoom or chart width; none so near an edge that its text would be cut off.
  const axisFont = `${term ? 12 : 11}px ${fontFamily}`;
  const tickText = (ms: number, first: boolean) => timeText(ms, first && tf >= 60 && tf < 1_440);
  let tickW = 0;
  for (const j of [0, Math.floor(view.length / 2), view.length - 1]) { const b = view[j]; if (b) tickW = Math.max(tickW, labelWidth(tickText(b.t, j === 0), axisFont)); }
  const every = Math.max(1, Math.ceil((tickW + 18) / Math.max(slot, 0.01)));
  // Bars on screen plus the empty future space right of the newest bar (times one frame apart), on the same spacing.
  const lastIdx = Math.max(start, Math.min(Math.floor(iOfX(plotW)), n - 1 + 400));
  const tickIdx: number[] = [];
  if (n > 0) for (let gi = start; gi <= lastIdx; gi++) if ((((n - 1 - gi) % every) + every) % every === 0) tickIdx.push(gi);
  const xTicks = tickIdx.map((gi) => ({ b: { t: gi < n ? bars[gi]!.t : tOfI(gi) }, i: gi - start }))
    .map(({ b, i }, j) => { const text = tickText(b.t, j === 0); return { b, i, x: xOfI(start + i), text, w: labelWidth(text, axisFont) }; })
    .filter(({ x, w }) => x - w / 2 >= 4 && x + w / 2 <= plotW - 4);

  // Paint candles / bars / line, volume and the grid. Only data, zoom, scroll, size or scale changes repaint: moving the
  // crosshair does not. Colours come from the stylesheet (a hidden probe), so themes and staff colours apply as before.
  const gridY = grid ? ticks.filter((v) => y(v) <= priceBottom - 4).map((v) => Math.round(y(v)) + 0.5) : [];
  const gridX = grid ? xTicks.map(({ i }) => Math.round(xOfI(start + i)) + 0.5) : [];
  const gridKey = `${gridY.join(',')}|${gridX.join(',')}`;
  useLayoutEffect(() => {
    const c = cv.current, pr = probe.current;
    if (!c || !size.w || !size.h) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) { c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr); }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    if (!scale) return;
    const col = (sel: string, prop: 'fill' | 'stroke') => { const el = pr?.querySelector(sel); return el ? getComputedStyle(el)[prop] : '#888'; };
    const upB = col('.ht-c--up rect', 'fill'), dnB = col('.ht-c--down rect', 'fill');
    const upW = col('.ht-c--up line', 'stroke'), dnW = col('.ht-c--down line', 'stroke');
    const lineC = col('.ht-line', 'stroke'), gridC = col('.ht-grid', 'stroke');
    const volUp = col('.ht-vol--up', 'fill'), volDn = col('.ht-vol--down', 'fill');
    g.save();
    g.translate(AX, 0);
    g.beginPath(); g.rect(0, 0, plotW, plotH); g.clip();
    if (gridY.length || gridX.length) {
      g.strokeStyle = gridC; g.lineWidth = 1; g.beginPath();
      for (const yy of gridY) { g.moveTo(0, yy); g.lineTo(plotW, yy); }
      for (const xx of gridX) { g.moveTo(xx, TOP - 8); g.lineTo(xx, plotH); }
      g.stroke();
    }
    if (!hideSeries) {
      const yy = (p: number) => { const r = (T.f(p) - scale.lo) / (scale.hi - scale.lo || 1); return TOP + (priceBottom - TOP - 8) * (so.invert ? r : 1 - r); };
      const w = Math.max(1, slot * (term ? 0.7 : 0.66));
      g.beginPath(); g.rect(0, 0, plotW, priceBottom); g.clip();
      if (showVol) {
        let vMax = 0;
        for (const b of view) vMax = Math.max(vMax, b.v);
        const volH = (priceBottom - TOP) * 0.16;
        if (vMax > 0) {
          g.globalAlpha = 0.28;
          view.forEach((b, j) => {
            const x = xOfI(start + j), h = Math.max(1, (b.v / vMax) * volH);
            g.fillStyle = b.c >= b.o ? volUp : volDn;
            g.fillRect(x - w / 2, priceBottom - 8 - h, w, h);
          });
          g.globalAlpha = 1;
        }
      }
      if (type === 'line' || type === 'area' || type === 'baseline') {
        const pts = view.map((b, j) => [xOfI(start + j), yy(b.c)] as const);
        const trace = () => { g.beginPath(); pts.forEach(([x, y0], j) => (j ? g.lineTo(x, y0) : g.moveTo(x, y0))); };
        const floor = priceBottom - 8;
        if (type === 'area' && pts.length) {
          const grad = g.createLinearGradient(0, TOP, 0, floor);
          grad.addColorStop(0, withAlpha(lineC, 0.32)); grad.addColorStop(1, withAlpha(lineC, 0.02));
          trace(); g.lineTo(pts[pts.length - 1]![0], floor); g.lineTo(pts[0]![0], floor); g.closePath(); g.fillStyle = grad; g.fill();
        }
        if (type === 'baseline' && pts.length) {
          // Base level: the middle of the price range on screen (as TradingView's default 50%).
          const yb = (TOP + floor) / 2;
          for (const [up, y0, y1] of [[true, 0, yb], [false, yb, priceBottom]] as const) {
            g.save(); g.beginPath(); g.rect(0, y0, plotW, y1 - y0); g.clip();
            trace(); g.lineTo(pts[pts.length - 1]![0], yb); g.lineTo(pts[0]![0], yb); g.closePath();
            g.fillStyle = withAlpha(up ? upW : dnW, 0.16); g.fill();
            trace(); g.strokeStyle = up ? upW : dnW; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
            g.restore();
          }
          g.strokeStyle = gridC; g.setLineDash([4, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(0, yb); g.lineTo(plotW, yb); g.stroke(); g.setLineDash([]);
        } else {
          trace(); g.strokeStyle = lineC; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
        }
      } else if (type === 'kagi') {
        // One vertical stroke per bar, joined by short shoulders; thick (yang) above the last shoulder, thin below.
        g.lineJoin = 'miter';
        for (let j = 0; j < view.length; j++) {
          const b = view[j]!, x = xOfI(start + j), nx = j + 1 < view.length ? xOfI(start + j + 1) : null;
          g.strokeStyle = b.thick ? upW : dnW; g.lineWidth = b.thick ? 3 : 1.2; g.beginPath();
          g.moveTo(x, yy(b.o)); g.lineTo(x, yy(b.c)); if (nx !== null) g.lineTo(nx, yy(b.c)); g.stroke();
        }
      } else if (type === 'pnf') {
        const bx = typed.box ?? 0;
        for (let j = 0; j < view.length; j++) {
          const b = view[j]!, x = xOfI(start + j), up = b.c >= b.o;
          const boxes = bx > 0 ? Math.min(400, Math.round((b.h - b.l) / bx) + 1) : 1;
          const r = Math.max(2, Math.min(w / 2, Math.abs(yy(b.l) - yy(b.l + bx)) / 2 - 0.5));
          g.strokeStyle = up ? upW : dnW; g.lineWidth = 1.5; g.beginPath();
          for (let q = 0; q < boxes; q++) {
            const cy = yy(b.l + q * bx);
            if (up) { g.moveTo(x - r, cy - r); g.lineTo(x + r, cy + r); g.moveTo(x + r, cy - r); g.lineTo(x - r, cy + r); }
            else { g.moveTo(x + r, cy); g.ellipse(x, cy, r, r, 0, 0, Math.PI * 2); }
          }
          g.stroke();
        }
      } else {
        const px = (v: number) => Math.round(v) + 0.5; // crisp one-pixel wicks
        for (let j = 0; j < view.length; j++) {
          const b = view[j]!, x = xOfI(start + j);
          if (x < -slot || x > plotW + slot) continue;
          const up = b.c >= b.o;
          if (type === 'bars') {
            const tick = Math.max(1, w / 2);
            g.strokeStyle = up ? upW : dnW; g.lineWidth = 1.4; g.beginPath();
            g.moveTo(px(x), yy(b.h)); g.lineTo(px(x), yy(b.l));
            g.moveTo(x - tick, px(yy(b.o))); g.lineTo(px(x), px(yy(b.o)));
            g.moveTo(px(x), px(yy(b.c))); g.lineTo(x + tick, px(yy(b.c)));
            g.stroke();
            continue;
          }
          const top = yy(Math.max(b.o, b.c)), bot = yy(Math.min(b.o, b.c));
          const bw = type === 'renko' || type === 'linebreak' ? Math.max(1, slot * 0.92) : w;
          const bxL = bw >= 3 ? Math.round(x - bw / 2) : x - bw / 2, bwR = bw >= 3 ? Math.round(bw) : bw, bh = Math.max(1, Math.round(bot - top));
          g.strokeStyle = up ? upW : dnW; g.lineWidth = 1; g.beginPath();
          if (type === 'hollow' && up) {
            g.moveTo(px(x), yy(b.h)); g.lineTo(px(x), Math.round(top)); g.moveTo(px(x), Math.round(top) + bh); g.lineTo(px(x), yy(b.l)); g.stroke();
            g.strokeRect(bxL + 0.5, Math.round(top) + 0.5, Math.max(1, bwR - 1), Math.max(1, bh - 1));
            continue;
          }
          if (type !== 'renko' && type !== 'linebreak') { g.moveTo(px(x), yy(b.h)); g.lineTo(px(x), yy(b.l)); g.stroke(); }
          g.fillStyle = up ? upB : dnB;
          g.fillRect(bxL, Math.round(top), bwR, bh);
        }
      }
    }
    g.restore();
    // xOfI and the strip positions follow from the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, scale, slot, endF, plotW, plotH, priceBottom, type, showVol, term, T, so.invert, size.w, size.h, AX, hideSeries, gridKey, start, typed.box, paintKey]);

  // Closed-market shading (terminal): only the parts on screen.
  const shades = term && n ? closed.map(([a, b]) => ({ x1: Math.max(0, xOfT(a)), x2: Math.min(plotW, xOfT(b)), edge: xOfT(a) }))
    .filter((s) => s.x2 > s.x1 + 0.5) : [];
  const marks = term && n ? events.map((ev) => ({ ...ev, x: xOfT(ev.t) })).filter((m) => m.x >= 6 && m.x <= plotW - 6) : [];
  const left = term && countdown && so.countdown && cur !== null ? countdownText(barLeftMs(tf, now)) : null;
  // Labels drawn over the axes (crosshair time and price, last price) hide the axis labels under them.
  const crossOn = !!hover && hover.x < plotW && hover.y < plotH && n > 0;
  const crossX = crossOn ? hover!.x : null;
  const crossText = crossOn ? timeText(tOfX(hover!.x), tf < 1_440) : '';
  const crossW = crossOn ? Math.ceil(labelWidth(crossText, axisFont)) + 16 : 0;
  const curY = cur !== null && so.lastLabel && scale ? y(cur) : null;
  const priceLabelHidden = (ty: number) => (curY !== null && ty > curY - 18 && ty < curY + (left ? 32 : 18))
    || (crossOn && hover!.y < priceBottom && Math.abs(ty - hover!.y) < 18);
  const change = term && legend ? { d: legend.c - legend.o, pct: legend.o ? ((legend.c - legend.o) / legend.o) * 100 : 0 } : null;
  const ry = ruler ? measure(ruler.a, ruler.b, digits, Math.round(iOfT(ruler.b.t) - iOfT(ruler.a.t))) : null;

  // Drawings: the one being moved is drawn from its moving copy; hidden ones are skipped.
  const sctx: ShapeCtx = { xOfT, tOfX, y, pOfY, barsBetween: (a, b) => iOfT(b) - iOfT(a), plotW, H: priceBottom, digits, bars, images };
  // Drawings are drawn again only when the chart's geometry, bars or pictures change (or the drawing itself), not on
  // every pointer move: the crosshair alone no longer rebuilds them. The geometry is sampled at two times and three
  // prices, which pins down the time and price scales (linear, percent or log).
  const vt0 = view[0]?.t ?? 0, vt1 = view[view.length - 1]?.t ?? 1;
  const geoSig = scale ? `${plotW}|${priceBottom}|${digits}|${xOfT(vt0)}|${xOfT(vt1)}|${y(scale.lo)}|${y((scale.lo + scale.hi) / 2)}|${y(scale.hi)}|${y(scale.hi * 1.37 + 1)}` : '';
  // Drawings that read the bars (positions, forecasts, profiles, VWAP, regression) are also drawn again on a new price.
  const bodyCache = useRef<{ sig: string; bars: unknown; images: unknown; map: WeakMap<Shape, ReactNode>; live: WeakMap<Shape, ReactNode> }>({ sig: '', bars: null, images: null, map: new WeakMap(), live: new WeakMap() });
  {
    const bc = bodyCache.current;
    if (bc.sig !== geoSig || bc.images !== images) { bc.sig = geoSig; bc.images = images; bc.map = new WeakMap(); bc.live = new WeakMap(); }
    if (bc.bars !== bars) { bc.bars = bars; bc.live = new WeakMap(); }
  }
  const bodyOf = (sh: Shape): ReactNode => {
    const m = BAR_SHAPES.has(sh.kind) ? bodyCache.current.live : bodyCache.current.map;
    if (m.has(sh)) return m.get(sh);
    const b = shapeBody(sh, sctx);
    m.set(sh, b);
    return b;
  };
  const moving = edit ? groupMove(edit) : (x: Shape) => x;
  const shown = hideShapes ? [] : shapes.filter((x) => !x.hidden).map((x) => (edit && edit.id === x.id ? edit.cur : moving(x)));
  const selShape = selected ? shown.find((x) => x.id === selected) ?? null : null;
  const hp = hover ? { t: tOfX(hover.x), p: pOfY(hover.y) } : null;
  let preview: Shape | null = null;
  if (isShapeKind(tool) && canDraw) {
    const need = toolDef(tool).points;
    if (brush && brush.length > 1) preview = newShape(tool, brush, 'preview');
    else if (draft.length && hp) {
      const pts = [...draft, hp];
      preview = typeof need === 'number' && pts.length < need ? newShape('polyline', pts, 'preview') : newShape(tool, pts, 'preview', tool === 'emoji' ? { emoji: sticker } : tool === 'icon' ? { icon: chartIcon } : tool === 'image' ? { img: 'preview' } : {});
      if (tool === 'long' || tool === 'short') preview = null;
    }
  }
  const handles = selShape ? handlesOf(selShape, sctx) : [];
  const barAt = selShape && !edit && shapeBar && handles.length ? (() => {
    const xs = handles.map((h) => h[0]), ys = handles.map((h) => h[1]);
    const cx = Math.max(140, Math.min(plotW - 140, (Math.min(...xs) + Math.max(...xs)) / 2)) + AX;
    const top = Math.min(...ys) - 58;
    return { left: cx, top: top > TOP ? top : Math.min(priceBottom - 50, Math.max(...ys) + 22) };
  })() : null;
  const acts: ChartActs = { reset: () => { setCount(Math.max(MIN_BARS, Math.min(MAX_BARS, startBars))); setBack(0); setFrozen(null); setManual(null); }, lockLine: setVlock, locked: vlock };
  // Multi-chart: send the crosshair time and this chart's view to the others; follow a view sent to this chart.
  const hoverT = hover && hover.x < plotW && n ? Math.round(tOfX(hover.x)) : null;
  useEffect(() => { crossBus?.emit(hoverT, busId); }, [crossBus, hoverT, busId]);
  const viewEndT = n ? bars[Math.max(0, Math.min(n - 1, Math.ceil(endF) - 1))]!.t : null;
  useEffect(() => { if (onView && viewEndT !== null) onView({ endT: viewEndT, count }); }, [onView, viewEndT, count]);
  useEffect(() => {
    if (!viewAt || !n) return;
    setCount(Math.max(MIN_BARS, Math.min(MAX_BARS, Math.round(viewAt.count))));
    setBack(clampBack(n - 1 - iOfT(viewAt.endT), Math.round(viewAt.count)));
    // iOfT and maxBack follow from bars and n.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewAt, n]);
  // Alt + R: reset the chart view (terminal only; not while typing).
  const resetRef = useRef(acts.reset);
  resetRef.current = acts.reset;
  useEffect(() => {
    if (!term) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (!e.altKey || e.shiftKey || e.key.toLowerCase() !== 'r' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault(); resetRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [term]);
  // Session breaks: where the calendar day changes in the chosen time zone (intraday frames only).
  const breaks = useMemo(() => {
    if (!term || !sessionBreaks || tf >= 1_440 || view.length < 2) return [];
    let f: Intl.DateTimeFormat;
    try { f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(zone ? { timeZone: zone } : {}) }); } catch { return []; }
    const out: number[] = [];
    let prev = f.format(view[0]!.t);
    for (let i = 1; i < view.length; i++) { const d = f.format(view[i]!.t); if (d !== prev) out.push(start + i); prev = d; }
    return out;
  }, [term, sessionBreaks, tf, view, zone, start]);
  /** Number text of a lower-pane study: volume in K/M, price-like studies in the market's digits. */
  function studyNum(type: string, v: number): string {
    if (!Number.isFinite(v)) return '';
    if (type === 'volume' || type === 'obv') { const a = Math.abs(v); return a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(0); }
    if (type === 'macd' || type === 'atr') return v.toFixed(digits);
    return v.toFixed(2);
  }
  /** Legend row of a study: title, values under the pointer, and eye / settings / remove buttons. */
  const studyRow = (st: Study) => {
    const d = studyDef(st.type);
    const c = calc.find((x) => x.st.id === st.id);
    const noVol = NEEDS_VOLUME.has(st.type) && !bars.some((b) => b.v > 0);
    const vals = c && li >= 0 ? d.outputs.map((o, j) => {
      if (st.off.includes(j)) return null;
      const v = c.out[j]![li - (c.shift[j] ?? 0)];
      return v === null || v === undefined ? null : { j, text: d.pane === 'price' ? fmt(v) : studyNum(st.type, v) };
    }).filter((x): x is { j: number; text: string } => x !== null) : [];
    return (
      <span key={st.id} className={`ht-legend__row ht-sdrow${st.hidden ? ' is-off' : ''}`}>
        <span className="ht-sdrow__name">{studyTitle(st)}</span>
        {noVol ? <span className="ht-sdrow__note">{t('tm.sd.noVolume')}</span> : vals.map((x) => <b key={x.j} style={{ color: st.colors[x.j] }}>{x.text}</b>)}
        {onStudy ? (
          <span className="ht-sdrow__btns">
            <button type="button" aria-label={t(st.hidden ? 'tm.sd.show' : 'tm.sd.hide', { name: studyTitle(st) })} title={t(st.hidden ? 'tm.sd.show' : 'tm.sd.hide', { name: studyTitle(st) })} onClick={() => onStudy(st.id, 'hide')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">{st.hidden ? <><path d="M2 12s3.5-6 10-6c2 0 3.7.6 5 1.4M22 12s-3.5 6-10 6c-2 0-3.7-.6-5-1.4" /><path d="M4 20L20 4" /></> : <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></>}</svg>
            </button>
            <button type="button" aria-label={t('tm.sd.settings', { name: studyTitle(st) })} title={t('tm.sd.settings', { name: studyTitle(st) })} onClick={() => onStudy(st.id, 'settings')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 2l8.5 5v10L12 22l-8.5-5V7z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
            <button type="button" aria-label={t('tm.sd.remove', { name: studyTitle(st) })} title={t('tm.sd.remove', { name: studyTitle(st) })} onClick={() => onStudy(st.id, 'remove')}>×</button>
          </span>
        ) : null}
      </span>
    );
  };
  const finishMulti = () => {
    if (!isShapeKind(tool) || toolDef(tool).points !== 'multi') return;
    // A double-click adds its point twice: keep one.
    const pts = draft.filter((q, i) => i === 0 || Math.abs(xOfT(q.t) - xOfT(draft[i - 1]!.t)) + Math.abs(y(q.p) - y(draft[i - 1]!.p)) > 3);
    if (pts.length >= 2) commit(tool, pts);
    setDraft([]);
  };

  return (
    <div className={`ht-chart${term ? ' ht-chart--term' : ''}${AX ? ' ht-chart--axleft' : ''}${legendShow && !legendShow.title ? ' ht-chart--no-title' : ''}${legendShow && !legendShow.ohlc ? ' ht-chart--no-ohlc' : ''}${legendShow && !legendShow.change ? ' ht-chart--no-change' : ''}${legendShow && !legendShow.studies ? ' ht-chart--no-studies' : ''}`} ref={box}>
      {watermark && size.w > 0 ? <div className="ht-watermark" aria-hidden="true" style={{ insetInlineStart: AX, inlineSize: plotW, blockSize: plotH }}><span>{symbol}</span><small>{tfLabel(tf)}</small></div> : null}
      <canvas ref={cv} className={`ht-chart__cv${seriesOnTop ? ' is-top' : ''}`} aria-hidden="true" style={{ width: size.w, height: size.h }} />
      {size.w > 0 && scale ? (
        <svg className="ht-chart__svg" width={size.w} height={size.h} role="img" aria-label={t('ht.chartLabel', { symbol })} data-tool={tool} data-cursor={term && tool === 'cross' ? cursor : undefined} xmlns="http://www.w3.org/2000/svg"
          onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          onPointerLeave={(e) => { setHover(null); if (!brush && !band && !edit && !(ruler && !ruler.done)) onUp(e); }}>
          <g ref={probe} className="ht-probe" aria-hidden="true">
            <g className="ht-c ht-c--up"><rect /><line /></g><g className="ht-c ht-c--down"><rect /><line /></g>
            <polyline className="ht-line" /><line className="ht-grid" /><rect className="ht-vol ht-vol--up" /><rect className="ht-vol ht-vol--down" />
          </g>
          <defs><clipPath id={clipId}><rect x={0} y={0} width={plotW} height={priceBottom} /></clipPath><clipPath id={`${clipId}p`}><rect x={0} y={priceBottom} width={plotW} height={plotH - priceBottom} /></clipPath></defs>
          <g transform={AX ? `translate(${AX},0)` : undefined}>
          {/* closed-market shading, under everything */}
          {shades.map((s, i) => (
            <g key={`s${i}`} className="ht-session">
              <rect x={s.x1} y={0} width={s.x2 - s.x1} height={plotH} />
              {s.edge >= 0 && s.edge <= plotW ? <line x1={s.edge} x2={s.edge} y1={0} y2={plotH} /> : null}
            </g>
          ))}
          {/* grid and price axis */}
          {ticks.filter((v) => y(v) <= priceBottom - 4 && !priceLabelHidden(y(v))).map((v) => (
            <g key={v}>
              <text className="ht-axis" x={axT} y={y(v) + 4}>{axisText(v)}</text>
            </g>
          ))}
          {xTicks.map(({ b, x, text, w }) => (crossX !== null && Math.abs(x - crossX) < (w + crossW) / 2 + 4 ? null : (
            <g key={b.t}>
              <text className="ht-axis" x={x} y={plotH + (term ? 21 : 16)} textAnchor="middle">{text}</text>
            </g>
          )))}
          <line className="ht-axis-line" x1={axL} x2={axL} y1={0} y2={plotH} />
          <line className="ht-axis-line" x1={0} x2={plotW} y1={plotH} y2={plotH} />
          {/* overlays on the price */}
          {ind.bb ? (
            <g className="ht-ind ht-ind--bb">
              <polyline points={pts(ind.bb.upper, y)} /><polyline points={pts(ind.bb.lower, y)} /><polyline className="ht-ind__mid" points={pts(ind.bb.mid, y)} />
            </g>
          ) : null}
          {ind.ma ? <polyline className="ht-ind ht-ind--ma" points={pts(ind.ma, y)} /> : null}
          {ind.ema ? <polyline className="ht-ind ht-ind--ema" points={pts(ind.ema, y)} /> : null}
          {/* RSI and MACD strips */}
          {osc.map((id, k2) => {
            const top = priceBottom + paneH * k2, bot = top + paneH;
            if (id === 'rsi') {
              const ys = (v: number) => top + 14 + (bot - top - 20) * (1 - v / 100);
              const last = atS(ind.rsi);
              return (
                <g key={id} className="ht-pane">
                  <line className="ht-axis-line" x1={0} x2={plotW} y1={top} y2={top} />
                  <line className="ht-grid" x1={0} x2={plotW} y1={ys(70)} y2={ys(70)} /><line className="ht-grid" x1={0} x2={plotW} y1={ys(30)} y2={ys(30)} />
                  <text className="ht-axis" x={axT} y={ys(70) + 4}>70</text><text className="ht-axis" x={axT} y={ys(30) + 4}>30</text>
                  <polyline className="ht-ind ht-ind--rsi" points={pts(ind.rsi, ys)} />
                  <text className="ht-pane__label" x={8} y={top + 12}>RSI {IND.rsi}{last !== null ? ` ${last.toFixed(1)}` : ` · ${t('ht.ind.more')}`}</text>
                </g>
              );
            }
            const m = ind.macd!;
            let lo = 0, hi = 0;
            for (let i = start; i < end; i++) for (const v of [m.line[i], m.signal[i], m.hist[i]]) if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
            const span = hi - lo || 1;
            const ys = (v: number) => top + 14 + (bot - top - 20) * (1 - (v - lo) / span);
            const w = Math.max(1, slot * 0.6);
            const lv = atS(m.line), sv = atS(m.signal);
            return (
              <g key={id} className="ht-pane">
                <line className="ht-axis-line" x1={0} x2={plotW} y1={top} y2={top} />
                <line className="ht-grid" x1={0} x2={plotW} y1={ys(0)} y2={ys(0)} />
                {view.map((b, i) => {
                  const h = m.hist[start + i];
                  if (h === null || h === undefined) return null;
                  const x = xOfI(start + i), y0 = ys(0), y1 = ys(h);
                  return <rect key={b.t} className={h >= 0 ? 'ht-hist ht-hist--up' : 'ht-hist ht-hist--down'} x={x - w / 2} width={w} y={Math.min(y0, y1)} height={Math.max(1, Math.abs(y1 - y0))} />;
                })}
                <polyline className="ht-ind ht-ind--macd" points={pts(m.line, ys)} />
                <polyline className="ht-ind ht-ind--signal" points={pts(m.signal, ys)} />
                <text className="ht-pane__label" x={8} y={top + 12}>MACD {IND.macd.fast},{IND.macd.slow},{IND.macd.signal}{lv !== null && sv !== null ? ` ${lv.toFixed(digits)} / ${sv.toFixed(digits)}` : ` · ${t('ht.ind.more')}`}</text>
              </g>
            );
          })}
          {/* built-in studies on the price */}
          <g clipPath={`url(#${clipId})`}>
            {calc.filter((c) => c.d.pane === 'price').map((c) => (
              <g key={c.st.id} className="ht-sd">
                {(c.d.fills ?? []).map(([a, b2]) => (c.st.off.includes(a) || c.st.off.includes(b2) ? null
                  : <path key={`f${a}`} className="ht-sd__fill" fill={c.st.colors[a]} d={studyFill(c.out[a]!, c.out[b2]!, c.shift[a] ?? 0, y)} />))}
                {c.d.outputs.map((o, j) => {
                  if (c.st.off.includes(j)) return null;
                  const sr = c.out[j]!, sh = c.shift[j] ?? 0;
                  if (o.kind === 'dots') {
                    const dots: ReactNode[] = [];
                    for (let i = Math.max(0, start - sh); i < Math.min(sr.length, end - sh); i++) { const v = sr[i]; if (v !== null && v !== undefined) dots.push(<circle key={i} cx={xOfI(i + sh)} cy={y(v)} r={1 + c.st.width * 0.6} fill={c.st.colors[j]} />); }
                    return <g key={j}>{dots}</g>;
                  }
                  return <path key={j} className="ht-sd__line" stroke={c.st.colors[j]} strokeWidth={c.st.width} d={studyPath(sr, sh, y, o.kind === 'step')} />;
                })}
              </g>
            ))}
          </g>
          {/* built-in studies in their own panes, under the legacy strips */}
          {subs.map((c, k3) => {
            const top = priceBottom + paneH * (osc.length + k3), bot = top + paneH;
            let lo = Infinity, hi = -Infinity;
            if (c.d.range) { lo = c.d.range[0]; hi = c.d.range[1]; }
            else {
              c.out.forEach((sr, j) => { if (c.st.off.includes(j)) return; const sh = c.shift[j] ?? 0; for (let i = start - sh; i < end - sh; i++) { const v = sr[i]; if (v !== null && v !== undefined) { if (v < lo) lo = v; if (v > hi) hi = v; } } });
              if (c.d.outputs.some((o) => o.kind === 'hist')) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
              if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
            }
            const span = hi - lo || Math.abs(hi) || 1;
            const ys = (v: number) => top + 8 + (bot - top - 14) * (1 - (v - lo) / span);
            const w = Math.max(1, slot * 0.6);
            return (
              <g key={c.st.id} className="ht-pane ht-sd">
                <line className="ht-axis-line" x1={0} x2={plotW} y1={top} y2={top} />
                {(c.d.hlines ?? []).map((h) => <g key={h}><line className="ht-sd__h" x1={0} x2={plotW} y1={ys(h)} y2={ys(h)} /><text className="ht-axis" x={axT} y={ys(h) + 4}>{h}</text></g>)}
                {!c.d.range ? <><text className="ht-axis" x={axT} y={top + 14}>{studyNum(c.st.type, hi)}</text><text className="ht-axis" x={axT} y={bot - 4}>{studyNum(c.st.type, lo)}</text></> : null}
                <g clipPath={`url(#${clipId}p)`} transform={`translate(0,0)`}>
                  {c.d.outputs.map((o, j) => {
                    if (c.st.off.includes(j)) return null;
                    const sr = c.out[j]!, sh = c.shift[j] ?? 0;
                    if (o.kind !== 'hist') return <path key={j} className="ht-sd__line" stroke={c.st.colors[j]} strokeWidth={c.st.width} d={studyPath(sr, sh, ys, o.kind === 'step')} />;
                    const rects: ReactNode[] = [];
                    for (let i = Math.max(0, start); i < Math.min(sr.length, end); i++) {
                      const v = sr[i];
                      if (v === null || v === undefined) continue;
                      const up = c.st.type === 'volume' ? bars[i]!.c >= bars[i]!.o : v >= 0;
                      const y0 = ys(Math.max(lo, 0)), y1 = ys(v);
                      rects.push(<rect key={i} className={up ? 'ht-hist ht-hist--up' : 'ht-hist ht-hist--down'} x={xOfI(i) - w / 2} width={w} y={Math.min(y0, y1)} height={Math.max(1, Math.abs(y1 - y0))} />);
                    }
                    return <g key={j}>{rects}</g>;
                  })}
                </g>
              </g>
            );
          })}
          {/* compare lines and script plots */}
          {cmp.map((c) => <polyline key={`c${c.symbol}`} className="ht-cmp" stroke={c.color} points={c.vals.map((v, j) => (v === null ? null : `${xOfI(start + j)},${y(v)}`)).filter(Boolean).join(' ')} />)}
          {scriptOut.map(({ st, out }) => out ? (
            <g key={`st${st.id}`} className="ht-study">
              {out.overlay ? out.hlines.map((h, j) => <line key={`h${j}`} className="ht-study__h" stroke={h.color} x1={0} x2={plotW} y1={y(h.price)} y2={y(h.price)} />) : null}
              {out.overlay ? out.plots.map((pl, j) => {
                const off = bars.length - pl.values.length;
                const ptsS: string[] = [];
                for (let i = start; i < end; i++) { const v = pl.values[i - off]; if (v !== null && v !== undefined) ptsS.push(`${xOfI(i)},${y(v)}`); }
                return <polyline key={`p${j}`} className="ht-study__line" stroke={pl.color} strokeWidth={pl.width} points={ptsS.join(' ')} />;
              }) : null}
              {out.shapes.map((sh, j) => {
                const off = bars.length - sh.on.length;
                const els: ReactNode[] = [];
                for (let i = start; i < end; i++) {
                  if (!sh.on[i - off]) continue;
                  const b = bars[i]!;
                  const x = xOfI(i);
                  const yy0 = sh.location === 'above' ? y(b.h) - 10 : y(b.l) + 10;
                  els.push(<g key={i}>{shapePath(sh.style, x, yy0, sh.color)}{sh.text ? <text className="ht-study__text" x={x} y={sh.location === 'above' ? yy0 - 10 : yy0 + 18} textAnchor="middle" fill={sh.color}>{sh.text}</text> : null}</g>);
                }
                return <g key={`s${j}`}><title>{sh.title}</title>{els}</g>;
              })}
            </g>
          ) : null)}
          {/* price (and volume): under the drawings unless brought to the front */}
          {/* position, order, alert and level lines */}
          {lines.map((l, i) => {
            const ly = y(l.price / k);
            if (ly < TOP - 10 || ly > priceBottom) return null;
            return (
              <g key={i} className={`ht-pl ht-pl--${l.tone}`}>
                <line x1={0} x2={plotW} y1={ly} y2={ly} />
                {(() => { const w = Math.min(plotW - 8, l.label.length * 6.6 + 12); const x0 = labelSide === 'right' ? plotW - w - 8 : 4; return <><rect x={x0} y={ly - 9} width={w} height={18} rx={3} /><text x={x0 + 6} y={ly + 4}>{l.label}</text></>; })()}
              </g>
            );
          })}
          {/* ruler and zoom area */}
          {ruler && ry ? (
            <g className={`ht-ruler ${ruler.b.p >= ruler.a.p ? 'is-up' : 'is-down'}`}>
              <rect x={Math.min(xOfT(ruler.a.t), xOfT(ruler.b.t))} y={Math.min(y(ruler.a.p), y(ruler.b.p))} width={Math.abs(xOfT(ruler.b.t) - xOfT(ruler.a.t))} height={Math.abs(y(ruler.b.p) - y(ruler.a.p))} />
              <text x={xOfT(ruler.b.t) + 8} y={y(ruler.b.p) + 4}>{`${ry.diff} (${ry.pct}) · ${t('tm.bars', { n: String(Math.abs(ry.bars)) })}`}</text>
            </g>
          ) : null}
          {band ? <rect className="ht-band" x={Math.min(band.x1, band.x2)} y={0} width={Math.abs(band.x2 - band.x1)} height={plotH} /> : null}
          {/* current bid and ask */}
          {ask !== null && askLine ? <line className="ht-ask" x1={0} x2={plotW} y1={y(ask / k)} y2={y(ask / k)} /> : null}
          {cur !== null ? (
            <g className="ht-bid">
              {so.lastLine ? <line x1={0} x2={plotW} y1={y(cur)} y2={y(cur)} /> : null}
              {so.lastLabel ? <>
                <rect x={axR} y={y(cur) - 10} width={AXIS_W - 2} height={left ? 34 : 20} rx={left ? 2 : 3} />
                <text x={axT} y={y(cur) + 4}>{axisText(cur)}</text>
                {left ? <text x={axT} y={y(cur) + 18}>{left}</text> : null}
              </> : null}
            </g>
          ) : null}
          {cmp.map((c) => c.vals.length && c.vals[c.vals.length - 1] !== null ? (
            <g key={`cl${c.symbol}`} className="ht-cmp-label"><rect x={axR} y={y(c.vals[c.vals.length - 1]!) - 9} width={AXIS_W - 2} height={18} rx={3} fill={c.color} />
              <text x={axT} y={y(c.vals[c.vals.length - 1]!) + 4}>{c.symbol}</text></g>
          ) : null)}
          {/* session boundary marks and calendar events on the time axis */}
          {shades.filter((s) => s.edge >= 8 && s.edge <= plotW - 8).map((s, i) => (
            <g key={`sm${i}`} className="ht-session-mark"><title>{t('tm.closed.mark')}</title>
              <circle cx={s.edge} cy={plotH - 14} r={9} /><path d={`M${s.edge - 4} ${plotH - 18}v8M${s.edge} ${plotH - 18}v8M${s.edge + 4} ${plotH - 18}v8`} /></g>
          ))}
          {marks.map((m) => (
            <g key={`e${m.t}${m.title}`} className={`ht-event ht-event--${m.importance}`}><title>{m.title}</title><circle cx={m.x} cy={plotH - 8} r={4} /></g>
          ))}
          {breaks.map((i) => <line key={`br${i}`} className="ht-break" x1={xOfI(i) - slot / 2} x2={xOfI(i) - slot / 2} y1={0} y2={plotH} />)}
          {vlock !== null ? (
            <g className="ht-vlock">
              <line x1={xOfT(vlock)} x2={xOfT(vlock)} y1={0} y2={plotH} />
              <rect x={xOfT(vlock) - 52} y={plotH + 2} width={104} height={AXIS_H - 4} rx={3} />
              <text x={xOfT(vlock)} y={plotH + (term ? 21 : 16)} textAnchor="middle">{timeText(vlock, tf < 1_440)}</text>
            </g>
          ) : null}
          {!hover && otherT !== null && n ? (() => {
            const sx = xOfT(otherT);
            return sx >= 0 && sx <= plotW ? (
              <g className="ht-synccross"><line x1={sx} x2={sx} y1={0} y2={plotH} />
                <rect x={sx - 52} y={plotH + 2} width={104} height={AXIS_H - 4} rx={3} />
                <text x={sx} y={plotH + (term ? 21 : 16)} textAnchor="middle">{timeText(otherT, tf < 1_440)}</text></g>
            ) : null;
          })() : null}
          {/* price scale: a double-click, or the A button while auto-fit is off, fits the prices to the bars again */}
          {/* Dragging the price scale up/down stretches or squeezes the prices around the middle (auto-fit then off). */}
          <rect className="ht-pricehit" x={so.left ? -AXIS_W : plotW} y={0} width={AXIS_W} height={priceBottom} onDoubleClick={() => setManual(null)}
            onPointerDown={(e) => axisDown(e, 'price')} onPointerMove={axisMove} onPointerUp={axisUp} onPointerCancel={axisUp} />
          {manual ? (
            <g className="ht-autobtn" role="button" tabIndex={0} aria-label={t('tm.scale.auto')} onClick={() => setManual(null)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setManual(null); } }}>
              <title>{t('tm.scale.auto')}</title>
              <rect x={(so.left ? -AXIS_W : plotW) + AXIS_W - 26} y={priceBottom - 26} width={20} height={20} rx={3} />
              <text x={(so.left ? -AXIS_W : plotW) + AXIS_W - 16} y={priceBottom - 12} textAnchor="middle">A</text>
            </g>
          ) : null}
          {/* crosshair */}
          {trail.length > 1 ? (
            <g className="ht-trail" aria-hidden="true">
              {trail.slice(1).map((q, i) => { const o = trail[i]!; const age = Math.min(1, (performance.now() - q.at) / TRAIL_MS); return <line key={`${q.at}-${i}`} x1={o.x} y1={o.y} x2={q.x} y2={q.y} strokeOpacity={1 - age} />; })}
            </g>
          ) : null}
          {hover && hover.x < plotW && hover.y < plotH ? (
            <g className={`ht-cross${term && tool === 'cross' && cursor !== 'cross' ? ` ht-cross--${cursor}` : ''}`}>
              {!term || tool !== 'cross' || cursor === 'cross' || cursor === 'magic' ? <>
                <line x1={0} x2={plotW} y1={hover.y} y2={hover.y} />
                <line x1={hover.x} x2={hover.x} y1={0} y2={plotH} /></> : null}
              {term && tool === 'cross' && (cursor === 'dot' || cursor === 'demo') ? <circle className="ht-cross__dot" cx={hover.x} cy={hover.y} r={cursor === 'demo' ? 5 : 3} /> : null}
              {hover.y < priceBottom ? <><rect x={axR} y={hover.y - 10} width={AXIS_W - 2} height={20} rx={3} />
                <text x={axT} y={hover.y + 4}>{axisText(pOfY(hover.y))}</text></> : null}
              <rect x={hover.x - crossW / 2} y={plotH + 2} width={crossW} height={AXIS_H - 4} rx={3} />
              <text x={hover.x} y={plotH + (term ? 21 : 16)} textAnchor="middle">{crossText}</text>
            </g>
          ) : null}
          <rect className="ht-hit" x={0} y={0} width={plotW} height={plotH} onPointerDown={onDown}
            onDoubleClick={finishMulti}
            onContextMenu={(e) => { if (!onChartMenu) return; e.preventDefault(); const p = local(e); onChartMenu({ x: e.clientX, y: e.clientY, price: pOfY(p.y), t: tOfX(p.x) }, acts); }} />
          {/* Dragging the time scale left/right squeezes or stretches the bars (the newest bar stays put); a click
              without a drag opens the time menu, a double-click goes back to the bars shown on open. */}
          <rect className="ht-timehit" x={0} y={plotH} width={plotW} height={AXIS_H}
            onPointerDown={(e) => axisDown(e, 'time')} onPointerMove={axisMove} onPointerUp={axisUp} onPointerCancel={axisUp}
            onDoubleClick={() => { setCount(Math.max(MIN_BARS, Math.min(MAX_BARS, startBars))); setBack((b) => clampBack(b, startBars)); }}
            onContextMenu={(e) => { e.preventDefault(); onTimeMenu?.({ x: e.clientX, y: e.clientY }, acts); }} />
          {/* drawings: above the pointer area, so the pointer tool can pick, move and right-click them */}
          {pickBar && hover && bars.length ? (() => {
            const i = Math.max(0, Math.min(bars.length - 1, Math.round(iOfX(hover.x))));
            const x = xOfI(i);
            return <g className="ht-pickbar" aria-hidden="true"><rect x={x} y={0} width={Math.max(0, plotW - x)} height={plotH} /><line x1={x} x2={x} y1={0} y2={plotH} /></g>;
          })() : null}
          <g className="ht-shapes" clipPath={`url(#${clipId})`}>
            {shown.map((sh) => {
              const body = bodyOf(sh);
              return (
                <g key={sh.id} opacity={sh.op} className={`ht-shape${sh.id === selected || multi.includes(sh.id) ? ' is-sel' : ''}${sh.id === nearId && tool === 'cross' && cursor === 'magic' ? ' is-near' : ''}${sh.locked || lockAll ? ' is-locked' : ''}`}
                  onPointerDown={(e) => startEdit(e, sh, null)}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onSelect?.(sh.id); onShapeMenu?.(sh.id, e.clientX, e.clientY); }}>
                  <g className="ht-shape__hit">{body}</g>
                  {body}
                </g>
              );
            })}
            {preview ? <g className="ht-shape is-draft">{shapeBody(preview, sctx)}</g> : null}
            {draft.map((q, i) => <circle key={`dp${i}`} className="ht-shape__handle is-draft" cx={xOfT(q.t)} cy={y(q.p)} r={4} />)}
          </g>
          {selShape ? handles.map(([hx, hy], i) => (
            <circle key={`h${i}`} className={`ht-shape__handle${selShape.locked || lockAll ? ' is-locked' : ''}`} cx={hx} cy={hy} r={5.5}
              onPointerDown={(e) => startEdit(e, selShape, selShape.kind === 'brush' || selShape.kind === 'highlighter' || selShape.kind === 'anchored' ? null : i)} />
          )) : null}
          </g>
        </svg>
      ) : null}
      {legend ? (
        <div className="ht-legend">
          <span className="ht-legend__title">
            {icon ? <span className="ht-legend__icon">{icon}</span> : null}
            <strong>{onTitle ? <button type="button" className="ht-legend__btn" aria-haspopup="dialog" title={t('tm.sym.open')} onClick={onTitle}>{name}</button> : name} · {onFrame ? <button type="button" className="ht-legend__btn" aria-haspopup="dialog" title={t('tm.ivl.open')} onClick={onFrame}>{tfLabel(tf)}</button> : tfLabel(tf)}{brick ? ` · ${t(`tm.type.${type}` as MessageKey)}${typed.box ? ` ${typed.box.toFixed(Math.min(digits, 8))}` : ''}` : ''}</strong>
            {legendExtra}
          </span>
          {hideSeries ? <button type="button" className="ht-legend__show" onClick={onShowSeries}>{t('tm.leg.show')}</button> : null}
          <span className={legend.c >= legend.o ? 'is-up' : 'is-down'}>
            <span className="ht-legend__pair">O <b>{fmt(legend.o)}</b></span> <span className="ht-legend__pair">H <b>{fmt(legend.h)}</b></span> <span className="ht-legend__pair">L <b>{fmt(legend.l)}</b></span> <span className="ht-legend__pair">C <b>{fmt(legend.c)}</b></span>
            {change ? <> <span className="ht-legend__pair ht-legend__chg"><b>{`${change.d >= 0 ? '+' : ''}${change.d.toFixed(pd)} (${change.pct >= 0 ? '+' : ''}${change.pct.toFixed(2)}%)`}</b></span></> : null}
          </span>
          {indLegend.map((x) => <span key={x.id} className={`ht-legend__ind ht-legend__ind--${x.id}`}>{x.text}</span>)}
          {cmp.length || scriptOut.length || (studyList ?? []).some((x) => studyDef(x.type).pane === 'price') ? (
            <span className="ht-legend__rows">
              {(studyList ?? []).filter((x) => studyDef(x.type).pane === 'price').map((st) => studyRow(st))}
              {cmp.map((c) => (
                <span key={c.symbol} className="ht-legend__row"><i className="ht-legend__dot" data-c={c.color}><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill={c.color} /></svg></i>{c.symbol}{c.last !== null ? ` ${c.last}` : ''}
                  {onRemoveCompare ? <button type="button" className="ht-legend__x" aria-label={t('tm.cmp.remove', { symbol: c.symbol })} title={t('tm.cmp.remove', { symbol: c.symbol })} onClick={() => onRemoveCompare(c.symbol)}>×</button> : null}</span>
              ))}
              {scriptOut.map(({ st, out, err }) => (
                <span key={st.id} className={`ht-legend__row${err ? ' is-err' : ''}`}>{out?.title ?? st.name}{err ? ` · ${err}` : ''}
                  {onRemoveStudy ? <button type="button" className="ht-legend__x" aria-label={t('tm.code.remove', { name: st.name })} title={t('tm.code.remove', { name: st.name })} onClick={() => onRemoveStudy(st.id)}>×</button> : null}</span>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
      {(studyList ?? []).filter((x) => studyDef(x.type).pane === 'sub').map((st) => {
        const k4 = subs.findIndex((c) => c.st.id === st.id);
        const top = k4 >= 0 ? priceBottom + paneH * (osc.length + k4) : null;
        if (top === null && !st.hidden) return null;
        // A hidden pane study keeps its row at the bottom of the price area, so it can be shown again.
        return <div key={st.id} className="ht-legend ht-legend--pane" style={{ top: top !== null ? top + 2 : priceBottom - 26, left: AX + 6 }}>{studyRow(st)}</div>;
      })}
      {canDraw ? <input ref={fileRef} type="file" hidden accept={IMAGE_TYPES.join(',')} aria-label={t('tm.img.pick')} onChange={(e) => { onPicture(e.target.files?.[0]); e.target.value = ''; }} /> : null}
      {imgErr ? <div className="ht-textin" role="alert" style={{ left: 8, top: 8 }}>{imgErr}</div> : null}
      {typing ? (
        <input className="ht-textin" autoFocus maxLength={200} aria-label={t('tm.tool.text')} placeholder={t('tm.textPh')} value={typing.text}
          style={{ left: Math.min(typing.x + AX, Math.max(0, plotW - 180)), top: Math.max(0, typing.y - 16) }}
          onChange={(e) => setTyping({ ...typing, text: e.target.value.slice(0, 200) })}
          onKeyDown={(e) => { if (e.key === 'Enter') finishText(); if (e.key === 'Escape') setTyping(null); }} onBlur={finishText} />
      ) : null}
      {barAt && selShape && shapeBar ? <div className="ht-shapebar" style={{ left: barAt.left, top: barAt.top }}>{shapeBar(selShape)}</div> : null}
      {olderBusy && size.w > 0 ? <div className="ht-older" role="status">{t('tm.hist.loading')}</div> : null}
      {size.w > 0 && !scale ? (
        <div className="ht-empty"><strong>{t('ht.chartWait')}</strong><span>{t('ht.chartWaitText')}</span></div>
      ) : null}
      {term ? (
        <div className="ht-nav" role="toolbar" aria-label={t('tm.nav.label')} style={{ left: AX + plotW / 2, top: Math.max(0, priceBottom - 46) }}>
          <button type="button" aria-label={t('ht.zoomOut')} title={t('ht.zoomOut')} onClick={() => setCount((c) => Math.min(MAX_BARS, Math.round(c * 1.3)))}><NavIcon d="M6 12h12" /></button>
          <button type="button" aria-label={t('ht.zoomIn')} title={t('ht.zoomIn')} onClick={() => setCount((c) => Math.max(MIN_BARS, Math.round(c / 1.3)))}><NavIcon d="M12 6v12M6 12h12" /></button>
          <button type="button" aria-label={t('tm.nav.left')} title={t('tm.nav.left')} onClick={() => setBack((b) => clampBack(b + Math.max(1, Math.round(count * 0.2))))}><NavIcon d="M14 6l-6 6 6 6" /></button>
          <button type="button" aria-label={t('tm.nav.right')} title={t('tm.nav.right')} disabled={b0 <= minBack} onClick={() => setBack((b) => clampBack(b - Math.max(1, Math.round(count * 0.2))))}><NavIcon d="M10 6l6 6-6 6" /></button>
          <button type="button" aria-label={t('tm.nav.reset')} title={t('tm.nav.reset')} onClick={acts.reset}><NavIcon d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" /></button>
          {Math.abs(b0) > 0.5 ? <button type="button" aria-label={t('ht.zoomReset')} title={t('ht.zoomReset')} onClick={() => setBack(0)}><NavIcon d="M6 6l6 6-6 6M13 6l6 6-6 6" /></button> : null}
        </div>
      ) : null}
      <div className={`ht-zoom${term ? ' is-term' : ''}`}>
        <button type="button" className="ht-ib" aria-label={t('ht.zoomOut')} title={t('ht.zoomOut')} onClick={() => setCount((c) => Math.min(MAX_BARS, Math.round(c * 1.3)))}>−</button>
        <button type="button" className="ht-ib" aria-label={t('ht.zoomIn')} title={t('ht.zoomIn')} onClick={() => setCount((c) => Math.max(MIN_BARS, Math.round(c / 1.3)))}>+</button>
        {Math.abs(b0) > 0.5 ? <button type="button" className="ht-ib" aria-label={t('ht.zoomReset')} title={t('ht.zoomReset')} onClick={() => setBack(0)}>⇥</button> : null}
      </div>
      {term && so.plus && onPlus && hover && hover.x < plotW && hover.y < priceBottom && scale ? (
        <button type="button" className="ht-plus" aria-label={t('tm.scale.plusAt', { price: fmt(pOfY(hover.y)) })} title={t('tm.scale.plusAt', { price: fmt(pOfY(hover.y)) })}
          data-y={Math.round(hover.y)} ref={(el) => { if (el) { el.style.top = `${hover.y - 10}px`; el.style.left = so.left ? '2px' : `${plotW + 2}px`; } }}
          onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); onPlus(pOfY(hover.y), e.clientX, e.clientY); }}>+</button>
      ) : null}
      {term && corner ? <div className="ht-corner">{corner}</div> : null}
      {term && onSettings && !corner ? (
        <button type="button" className="ht-gear" aria-label={settingsLabel} title={settingsLabel} onClick={onSettings}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></svg>
        </button>
      ) : null}
    </div>
  );
}

/** A plotshape mark at (x, y), drawn with plain SVG. */
function shapePath(style: ShapeStyle, x: number, y: number, color: string): ReactNode {
  const r = 5;
  switch (style) {
    case 'triangleup': case 'arrowup': case 'labelup': return <path className="ht-study__shape" fill={color} d={`M${x} ${y - r}L${x + r} ${y + r}L${x - r} ${y + r}Z`} />;
    case 'triangledown': case 'arrowdown': case 'labeldown': return <path className="ht-study__shape" fill={color} d={`M${x} ${y + r}L${x + r} ${y - r}L${x - r} ${y - r}Z`} />;
    case 'circle': return <circle className="ht-study__shape" fill="none" stroke={color} strokeWidth={1.6} cx={x} cy={y} r={r - 1} />;
    case 'square': return <rect className="ht-study__shape" fill={color} x={x - r + 1} y={y - r + 1} width={2 * r - 2} height={2 * r - 2} />;
    case 'diamond': return <path className="ht-study__shape" fill={color} d={`M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`} />;
    default: return <path className="ht-study__shape" stroke={color} strokeWidth={1.8} d={`M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`} />;
  }
}

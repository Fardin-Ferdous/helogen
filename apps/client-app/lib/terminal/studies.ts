// Built-in indicators of the Helogen terminal (owner's brief 2026-12-14, "Indicators"): 23 standard studies, each
// with its inputs, outputs and the maths that makes them, worked out in the browser from the chart's own customer
// bars. Display only: no order uses these numbers. A value that needs more history than there is stays null (the
// line starts later), never a made-up number. Pure: no React, no DOM.
import { sma, ema, rsi as rsiCalc, bollinger, macd as macdCalc, type IndicatorId } from '../indicators';

export type Series = (number | null)[];
export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

export const STUDY_CATS = ['trend', 'momentum', 'volatility', 'volume', 'levels'] as const;
export type StudyCat = (typeof STUDY_CATS)[number];
export const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'] as const;
export type Source = (typeof SOURCES)[number];

export interface InputDef { key: string; kind: 'int' | 'num' | 'source'; def: number; min: number; max: number; step?: number }
/** line; hist: bars from zero (green/red by sign or by the bar); dots; step: a level that jumps between periods. */
export interface OutDef { key: string; kind: 'line' | 'hist' | 'dots' | 'step'; color: string }
export interface StudyDef {
  id: StudyType; cat: StudyCat; pane: 'price' | 'sub'; short: string; popular?: boolean;
  inputs: readonly InputDef[]; outputs: readonly OutDef[];
  /** Reference lines of a lower pane (RSI 30/70). */
  hlines?: readonly number[];
  /** Fixed scale of a lower pane. */
  range?: readonly [number, number];
  /** Shaded area between two outputs (by index). */
  fills?: readonly (readonly [number, number])[];
}

const src = (def = 0): InputDef => ({ key: 'source', kind: 'source', def, min: 0, max: SOURCES.length - 1 });
const len = (def: number, key = 'length', max = 500): InputDef => ({ key, kind: 'int', def, min: 1, max });
const num = (key: string, def: number, min: number, max: number, step = 0.1): InputDef => ({ key, kind: 'num', def, min, max, step });
const C = { blue: '#2962FF', orange: '#FF9800', purple: '#7E57C2', teal: '#089981', red: '#F23645', yellow: '#F7C948', grey: '#787B86', cyan: '#00BCD4', pink: '#E91E63', green: '#4CAF50' };

export const STUDY_DEFS = [
  { id: 'sma', cat: 'trend', pane: 'price', short: 'MA', popular: true, inputs: [len(9), src()], outputs: [{ key: 'ma', kind: 'line', color: C.blue }] },
  { id: 'ema', cat: 'trend', pane: 'price', short: 'EMA', popular: true, inputs: [len(9), src()], outputs: [{ key: 'ema', kind: 'line', color: C.orange }] },
  { id: 'wma', cat: 'trend', pane: 'price', short: 'WMA', inputs: [len(9), src()], outputs: [{ key: 'wma', kind: 'line', color: C.purple }] },
  { id: 'bb', cat: 'volatility', pane: 'price', short: 'BB', popular: true, inputs: [len(20), num('mult', 2, 0.1, 10), src()],
    outputs: [{ key: 'basis', kind: 'line', color: C.pink }, { key: 'upper', kind: 'line', color: C.blue }, { key: 'lower', kind: 'line', color: C.blue }], fills: [[1, 2]] },
  { id: 'vwap', cat: 'volume', pane: 'price', short: 'VWAP', popular: true, inputs: [src(5)], outputs: [{ key: 'vwap', kind: 'line', color: C.blue }] },
  { id: 'rsi', cat: 'momentum', pane: 'sub', short: 'RSI', popular: true, inputs: [len(14), src()], outputs: [{ key: 'rsi', kind: 'line', color: C.purple }], hlines: [30, 50, 70], range: [0, 100] },
  { id: 'macd', cat: 'momentum', pane: 'sub', short: 'MACD', popular: true, inputs: [len(12, 'fast'), len(26, 'slow'), len(9, 'signal'), src()],
    outputs: [{ key: 'hist', kind: 'hist', color: C.teal }, { key: 'macd', kind: 'line', color: C.blue }, { key: 'signal', kind: 'line', color: C.orange }], hlines: [0] },
  { id: 'stoch', cat: 'momentum', pane: 'sub', short: 'Stoch', popular: true, inputs: [len(14, 'k'), len(1, 'smoothK', 50), len(3, 'd', 50)],
    outputs: [{ key: 'k', kind: 'line', color: C.blue }, { key: 'd', kind: 'line', color: C.orange }], hlines: [20, 50, 80], range: [0, 100] },
  { id: 'stochrsi', cat: 'momentum', pane: 'sub', short: 'Stoch RSI', inputs: [len(3, 'k', 50), len(3, 'd', 50), len(14, 'rsiLength'), len(14, 'stochLength'), src()],
    outputs: [{ key: 'k', kind: 'line', color: C.blue }, { key: 'd', kind: 'line', color: C.orange }], hlines: [20, 50, 80], range: [0, 100] },
  { id: 'atr', cat: 'volatility', pane: 'sub', short: 'ATR', popular: true, inputs: [len(14)], outputs: [{ key: 'atr', kind: 'line', color: C.red }] },
  { id: 'adx', cat: 'trend', pane: 'sub', short: 'ADX', inputs: [len(14, 'diLength'), len(14, 'adxSmoothing')],
    outputs: [{ key: 'adx', kind: 'line', color: C.red }, { key: 'plusDI', kind: 'line', color: C.blue }, { key: 'minusDI', kind: 'line', color: C.orange }], hlines: [20] },
  { id: 'cci', cat: 'momentum', pane: 'sub', short: 'CCI', inputs: [len(20), src(5)], outputs: [{ key: 'cci', kind: 'line', color: C.blue }], hlines: [-100, 0, 100] },
  { id: 'willr', cat: 'momentum', pane: 'sub', short: '%R', inputs: [len(14)], outputs: [{ key: 'r', kind: 'line', color: C.purple }], hlines: [-80, -50, -20], range: [-100, 0] },
  { id: 'ichimoku', cat: 'trend', pane: 'price', short: 'Ichimoku', popular: true, inputs: [len(9, 'conversion'), len(26, 'base'), len(52, 'spanB'), len(26, 'displacement', 200)],
    outputs: [{ key: 'conversion', kind: 'line', color: C.blue }, { key: 'base', kind: 'line', color: C.red }, { key: 'lagging', kind: 'line', color: C.green },
      { key: 'spanA', kind: 'line', color: C.teal }, { key: 'spanB', kind: 'line', color: C.red }], fills: [[3, 4]] },
  { id: 'psar', cat: 'trend', pane: 'price', short: 'SAR', inputs: [num('start', 0.02, 0.001, 1, 0.001), num('increment', 0.02, 0.001, 1, 0.001), num('maximum', 0.2, 0.01, 1, 0.01)],
    outputs: [{ key: 'sar', kind: 'dots', color: C.blue }] },
  { id: 'supertrend', cat: 'trend', pane: 'price', short: 'Supertrend', popular: true, inputs: [len(10, 'atrLength'), num('factor', 3, 0.1, 20)],
    outputs: [{ key: 'up', kind: 'step', color: C.teal }, { key: 'down', kind: 'step', color: C.red }] },
  { id: 'volume', cat: 'volume', pane: 'sub', short: 'Vol', popular: true, inputs: [len(20, 'maLength')], outputs: [{ key: 'volume', kind: 'hist', color: C.teal }, { key: 'ma', kind: 'line', color: C.blue }] },
  { id: 'obv', cat: 'volume', pane: 'sub', short: 'OBV', inputs: [], outputs: [{ key: 'obv', kind: 'line', color: C.blue }] },
  { id: 'mfi', cat: 'volume', pane: 'sub', short: 'MFI', inputs: [len(14)], outputs: [{ key: 'mfi', kind: 'line', color: C.purple }], hlines: [20, 50, 80], range: [0, 100] },
  { id: 'pivfib', cat: 'levels', pane: 'price', short: 'Pivots Fib', inputs: [],
    outputs: ['P', 'R1', 'S1', 'R2', 'S2', 'R3', 'S3'].map((k, i) => ({ key: k, kind: 'step' as const, color: i === 0 ? C.orange : i % 2 ? C.red : C.teal })) },
  { id: 'pivstd', cat: 'levels', pane: 'price', short: 'Pivots', inputs: [],
    outputs: ['P', 'R1', 'S1', 'R2', 'S2', 'R3', 'S3'].map((k, i) => ({ key: k, kind: 'step' as const, color: i === 0 ? C.orange : i % 2 ? C.red : C.teal })) },
  { id: 'donchian', cat: 'volatility', pane: 'price', short: 'DC', inputs: [len(20)],
    outputs: [{ key: 'basis', kind: 'line', color: C.orange }, { key: 'upper', kind: 'line', color: C.blue }, { key: 'lower', kind: 'line', color: C.blue }], fills: [[1, 2]] },
  { id: 'keltner', cat: 'volatility', pane: 'price', short: 'KC', inputs: [len(20), num('mult', 2, 0.1, 10), len(10, 'atrLength')],
    outputs: [{ key: 'basis', kind: 'line', color: C.blue }, { key: 'upper', kind: 'line', color: C.blue }, { key: 'lower', kind: 'line', color: C.blue }], fills: [[1, 2]] },
] as const satisfies readonly (Omit<StudyDef, 'id'> & { id: string })[];

export type StudyType = (typeof STUDY_DEFS)[number]['id'];
const DEFS = new Map<string, StudyDef>(STUDY_DEFS.map((d) => [d.id, d as unknown as StudyDef]));
export const studyDef = (id: StudyType): StudyDef => DEFS.get(id)!;
export const isStudyType = (v: unknown): v is StudyType => typeof v === 'string' && DEFS.has(v);

/* ---------------- a study on the chart ---------------- */
export const STUDY_COLORS = ['#2962FF', '#FF9800', '#7E57C2', '#089981', '#F23645', '#F7C948', '#787B86', '#00BCD4', '#E91E63', '#4CAF50', '#FFFFFF'] as const;
export const STUDIES_MAX = 12;
export interface Study {
  id: string; type: StudyType;
  /** One number per input, in the definition's order (a source is its place in SOURCES). */
  inputs: number[];
  /** One colour per output. */
  colors: string[];
  width: 1 | 2 | 3 | 4;
  /** Outputs switched off (by index). */
  off: number[];
  hidden?: boolean;
}
export function newStudy(type: StudyType, id: string): Study {
  const d = studyDef(type);
  return { id, type, inputs: d.inputs.map((i) => i.def), colors: d.outputs.map((o) => o.color), width: 1, off: [] };
}
const ID = /^[A-Za-z0-9_-]{4,40}$/;
const HEX = /^#[0-9A-F]{6}$/;
const KEYS = new Set(['id', 'type', 'inputs', 'colors', 'width', 'off', 'hidden']);
export function inputOk(def: InputDef, v: unknown): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < def.min || v > def.max) return false;
  return def.kind === 'num' || Number.isInteger(v);
}
export function isStudy(v: unknown): v is Study {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (!Object.keys(o).every((k) => KEYS.has(k))) return false;
  if (typeof o.id !== 'string' || !ID.test(o.id) || !isStudyType(o.type)) return false;
  const d = studyDef(o.type);
  if (!Array.isArray(o.inputs) || o.inputs.length !== d.inputs.length || !o.inputs.every((x, i) => inputOk(d.inputs[i]!, x))) return false;
  if (!Array.isArray(o.colors) || o.colors.length !== d.outputs.length || !o.colors.every((c) => typeof c === 'string' && HEX.test(c))) return false;
  if (![1, 2, 3, 4].includes(o.width as number)) return false;
  if (!Array.isArray(o.off) || o.off.length > d.outputs.length || !o.off.every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < d.outputs.length) || new Set(o.off).size !== o.off.length) return false;
  if (o.hidden !== undefined && typeof o.hidden !== 'boolean') return false;
  return true;
}
export const isStudyList = (v: unknown): v is Study[] => Array.isArray(v) && v.length <= STUDIES_MAX && v.every(isStudy) && new Set(v.map((s) => (s as Study).id)).size === v.length;
export const isStudyFavs = (v: unknown): v is StudyType[] => Array.isArray(v) && v.length <= STUDY_DEFS.length && v.every(isStudyType) && new Set(v).size === v.length;

/** The indicators of the old menu as studies with the same settings (MA 20, EMA 50, BB 20/2, RSI 14, MACD 12/26/9). */
export function legacyStudy(id: IndicatorId): Study {
  switch (id) {
    case 'ma': return { ...newStudy('sma', 'old-ma'), inputs: [20, 0] };
    case 'ema': return { ...newStudy('ema', 'old-ema'), inputs: [50, 0] };
    case 'bb': return newStudy('bb', 'old-bb');
    case 'rsi': return newStudy('rsi', 'old-rsi');
    case 'macd': return newStudy('macd', 'old-macd');
  }
}

/** "RSI 14", "BB 20 2", "MACD 12 26 9 close" — the legend title. Sources other than close are named. */
export function studyTitle(s: Study): string {
  const d = studyDef(s.type);
  const parts = d.inputs.map((inp, i) => inp.kind === 'source' ? (s.inputs[i] === inp.def ? '' : SOURCES[s.inputs[i]!]!) : String(s.inputs[i]));
  return [d.short, ...parts.filter(Boolean)].join(' ');
}

/* ---------------- maths ---------------- */
const nulls = (n: number): Series => new Array(n).fill(null);
export function source(bars: readonly Bar[], s: Source): number[] {
  switch (s) {
    case 'close': return bars.map((b) => b.c);
    case 'open': return bars.map((b) => b.o);
    case 'high': return bars.map((b) => b.h);
    case 'low': return bars.map((b) => b.l);
    case 'hl2': return bars.map((b) => (b.h + b.l) / 2);
    case 'hlc3': return bars.map((b) => (b.h + b.l + b.c) / 3);
    case 'ohlc4': return bars.map((b) => (b.o + b.h + b.l + b.c) / 4);
  }
}
/** A moving function over a series that may start with nulls: applied from the first value, nulls before it. */
function onDefined(sr: Series, f: (v: number[]) => Series): Series {
  const s0 = sr.findIndex((x) => x !== null);
  const out = nulls(sr.length);
  if (s0 < 0) return out;
  const r = f(sr.slice(s0) as number[]);
  r.forEach((x, i) => { out[s0 + i] = x; });
  return out;
}
export function wma(values: readonly number[], n: number): Series {
  const out = nulls(values.length);
  const w = (n * (n + 1)) / 2;
  for (let i = n - 1; i < values.length; i++) { let s = 0; for (let j = 0; j < n; j++) s += values[i - j]! * (n - j); out[i] = s / w; }
  return out;
}
/** Wilder's moving average (RMA), seeded with the simple average of the first n values. */
export function rma(values: readonly number[], n: number): Series {
  const out = nulls(values.length);
  if (n < 1 || values.length < n) return out;
  let e = 0;
  for (let i = 0; i < n; i++) e += values[i]!;
  e /= n; out[n - 1] = e;
  for (let i = n; i < values.length; i++) { e = (e * (n - 1) + values[i]!) / n; out[i] = e; }
  return out;
}
const trueRange = (bars: readonly Bar[]) => bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1]!.c), Math.abs(b.l - bars[i - 1]!.c))));
export const atr = (bars: readonly Bar[], n: number) => rma(trueRange(bars), n);
function highest(vals: readonly number[], n: number): Series { const out = nulls(vals.length); for (let i = n - 1; i < vals.length; i++) { let m = -Infinity; for (let j = i - n + 1; j <= i; j++) if (vals[j]! > m) m = vals[j]!; out[i] = m; } return out; }
function lowest(vals: readonly number[], n: number): Series { const out = nulls(vals.length); for (let i = n - 1; i < vals.length; i++) { let m = Infinity; for (let j = i - n + 1; j <= i; j++) if (vals[j]! < m) m = vals[j]!; out[i] = m; } return out; }
const smaS = (sr: Series, n: number) => onDefined(sr, (v) => sma(v, n));

/** Volume-weighted average price, starting again each UTC day. */
export function vwap(bars: readonly Bar[], vals: readonly number[]): Series {
  const out = nulls(bars.length);
  let day = -1, pv = 0, vv = 0;
  bars.forEach((b, i) => {
    const d = Math.floor(b.t / 86_400_000);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    pv += vals[i]! * b.v; vv += b.v;
    out[i] = vv > 0 ? pv / vv : null; // no volume from the source: no VWAP, never a guess
  });
  return out;
}
export function stoch(bars: readonly Bar[], kLen: number, smoothK: number, dLen: number): [Series, Series] {
  const hh = highest(bars.map((b) => b.h), kLen), ll = lowest(bars.map((b) => b.l), kLen);
  const raw: Series = bars.map((b, i) => (hh[i] === null ? null : hh[i]! === ll[i]! ? 50 : (100 * (b.c - ll[i]!)) / (hh[i]! - ll[i]!)));
  const k = smaS(raw, smoothK);
  return [k, smaS(k, dLen)];
}
export function stochRsi(vals: readonly number[], kLen: number, dLen: number, rsiLen: number, stochLen: number): [Series, Series] {
  const r = rsiCalc(vals, rsiLen);
  const raw = nulls(vals.length);
  for (let i = 0; i < vals.length; i++) {
    if (i - stochLen + 1 < 0) continue;
    let hi = -Infinity, lo = Infinity, ok = true;
    for (let j = i - stochLen + 1; j <= i; j++) { const v = r[j]; if (v === null || v === undefined) { ok = false; break; } hi = Math.max(hi, v); lo = Math.min(lo, v); }
    if (ok) raw[i] = hi === lo ? 50 : (100 * (r[i]! - lo)) / (hi - lo);
  }
  const k = smaS(raw, kLen);
  return [k, smaS(k, dLen)];
}
export function adx(bars: readonly Bar[], diLen: number, adxLen: number): [Series, Series, Series] {
  const n = bars.length;
  const plus: number[] = [0], minus: number[] = [0];
  for (let i = 1; i < n; i++) {
    const up = bars[i]!.h - bars[i - 1]!.h, down = bars[i - 1]!.l - bars[i]!.l;
    plus.push(up > down && up > 0 ? up : 0); minus.push(down > up && down > 0 ? down : 0);
  }
  const tr = rma(trueRange(bars), diLen), p = rma(plus, diLen), m = rma(minus, diLen);
  const pdi: Series = tr.map((t, i) => (t === null || t === 0 ? null : (100 * p[i]!) / t));
  const mdi: Series = tr.map((t, i) => (t === null || t === 0 ? null : (100 * m[i]!) / t));
  const dx: Series = pdi.map((a, i) => (a === null || mdi[i] === null ? null : a + mdi[i]! === 0 ? 0 : (100 * Math.abs(a - mdi[i]!)) / (a + mdi[i]!)));
  return [onDefined(dx, (v) => rma(v, adxLen)), pdi, mdi];
}
export function cci(vals: readonly number[], n: number): Series {
  const m = sma(vals, n);
  const out = nulls(vals.length);
  for (let i = n - 1; i < vals.length; i++) {
    let dev = 0;
    for (let j = i - n + 1; j <= i; j++) dev += Math.abs(vals[j]! - m[i]!);
    dev /= n;
    out[i] = dev === 0 ? 0 : (vals[i]! - m[i]!) / (0.015 * dev);
  }
  return out;
}
export function willr(bars: readonly Bar[], n: number): Series {
  const hh = highest(bars.map((b) => b.h), n), ll = lowest(bars.map((b) => b.l), n);
  return bars.map((b, i) => (hh[i] === null ? null : hh[i]! === ll[i]! ? -50 : (-100 * (hh[i]! - b.c)) / (hh[i]! - ll[i]!)));
}
/** Ichimoku: conversion, base, lagging (close drawn `disp - 1` bars back), span A and B (drawn `disp - 1` bars ahead). */
export function ichimoku(bars: readonly Bar[], conv: number, base: number, spanB: number): Series[] {
  const mid = (n: number) => { const h = highest(bars.map((b) => b.h), n), l = lowest(bars.map((b) => b.l), n); return h.map((x, i) => (x === null ? null : (x + l[i]!) / 2)); };
  const cv = mid(conv), bs = mid(base);
  const a: Series = cv.map((x, i) => (x === null || bs[i] === null ? null : (x + bs[i]!) / 2));
  return [cv, bs, bars.map((b) => b.c), a, mid(spanB)];
}
export function psar(bars: readonly Bar[], start: number, inc: number, max: number): Series {
  const out = nulls(bars.length);
  if (bars.length < 2) return out;
  let up = bars[1]!.c >= bars[0]!.c;
  let sar = up ? bars[0]!.l : bars[0]!.h, ep = up ? bars[1]!.h : bars[1]!.l, af = start;
  out[1] = sar;
  for (let i = 2; i < bars.length; i++) {
    const b = bars[i]!, p1 = bars[i - 1]!, p2 = bars[i - 2]!;
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, p1.l, p2.l);
      if (b.l < sar) { up = false; sar = ep; ep = b.l; af = start; }
      else if (b.h > ep) { ep = b.h; af = Math.min(max, af + inc); }
    } else {
      sar = Math.max(sar, p1.h, p2.h);
      if (b.h > sar) { up = true; sar = ep; ep = b.h; af = start; }
      else if (b.l < ep) { ep = b.l; af = Math.min(max, af + inc); }
    }
    out[i] = sar;
  }
  return out;
}
/** Supertrend: the band under the price while the trend is up (first series), over it while down (second). */
export function supertrend(bars: readonly Bar[], n: number, factor: number): [Series, Series] {
  const a = atr(bars, n);
  const upS = nulls(bars.length), dnS = nulls(bars.length);
  let fu = 0, fl = 0, dir = 1, started = false;
  for (let i = 0; i < bars.length; i++) {
    const v = a[i];
    if (v === null || v === undefined) continue;
    const b = bars[i]!, hl2 = (b.h + b.l) / 2;
    const bu = hl2 + factor * v, bl = hl2 - factor * v;
    const pc = i > 0 ? bars[i - 1]!.c : b.c;
    if (!started) { fu = bu; fl = bl; dir = b.c >= hl2 ? 1 : -1; started = true; }
    else {
      fu = bu < fu || pc > fu ? bu : fu;
      fl = bl > fl || pc < fl ? bl : fl;
      if (dir === -1 && b.c > fu) dir = 1; else if (dir === 1 && b.c < fl) dir = -1;
    }
    if (dir === 1) upS[i] = fl; else dnS[i] = fu;
  }
  return [upS, dnS];
}
export function obv(bars: readonly Bar[]): Series {
  let s = 0;
  return bars.map((b, i) => { if (i > 0) s += b.c > bars[i - 1]!.c ? b.v : b.c < bars[i - 1]!.c ? -b.v : 0; return s; });
}
export function mfi(bars: readonly Bar[], n: number): Series {
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  const out = nulls(bars.length);
  for (let i = n; i < bars.length; i++) {
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) { const f = tp[j]! * bars[j]!.v; if (tp[j]! > tp[j - 1]!) pos += f; else if (tp[j]! < tp[j - 1]!) neg += f; }
    out[i] = pos + neg === 0 ? 50 : neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}
/** Pivot levels from the previous period: days for intraday frames, weeks for days, months for weeks and longer. */
export function pivots(bars: readonly Bar[], tf: number, kind: 'fib' | 'std'): Series[] {
  const out: Series[] = Array.from({ length: 7 }, () => nulls(bars.length));
  const key = (t: number) => {
    if (tf < 1_440) return Math.floor(t / 86_400_000);
    if (tf < 10_080) return Math.floor((t / 86_400_000 - 4) / 7); // weeks from Monday
    const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth();
  };
  let cur = Number.NaN, ph = 0, pl = 0, pc = 0, h = -Infinity, l = Infinity, c = 0, have = false;
  bars.forEach((b, i) => {
    const k = key(b.t);
    if (k !== cur) { if (!Number.isNaN(cur)) { ph = h; pl = l; pc = c; have = true; } cur = k; h = -Infinity; l = Infinity; }
    h = Math.max(h, b.h); l = Math.min(l, b.l); c = b.c;
    if (!have) return;
    const p = (ph + pl + pc) / 3, r = ph - pl;
    const lv = kind === 'fib'
      ? [p, p + 0.382 * r, p - 0.382 * r, p + 0.618 * r, p - 0.618 * r, p + r, p - r]
      : [p, 2 * p - pl, 2 * p - ph, p + r, p - r, ph + 2 * (p - pl), pl - 2 * (ph - p)];
    lv.forEach((v, j) => { out[j]![i] = v; });
  });
  return out;
}
export function donchian(bars: readonly Bar[], n: number): Series[] {
  const up = highest(bars.map((b) => b.h), n), lo = lowest(bars.map((b) => b.l), n);
  return [up.map((x, i) => (x === null ? null : (x + lo[i]!) / 2)), up, lo];
}
export function keltner(bars: readonly Bar[], n: number, mult: number, atrLen: number): Series[] {
  const mid = ema(bars.map((b) => b.c), n), a = atr(bars, atrLen);
  return [mid, mid.map((m, i) => (m === null || a[i] === null ? null : m + mult * a[i]!)), mid.map((m, i) => (m === null || a[i] === null ? null : m - mult * a[i]!))];
}

/** Every output of a study over all bars, and how far each one is drawn ahead (+) or back (−) in bars. */
export function computeStudy(s: Study, bars: readonly Bar[], tf: number): { out: Series[]; shift: number[] } {
  const v = s.inputs;
  const d = studyDef(s.type);
  const srcAt = d.inputs.findIndex((i) => i.kind === 'source');
  const vals = srcAt >= 0 ? source(bars, SOURCES[v[srcAt]!] ?? 'close') : bars.map((b) => b.c);
  const none = d.outputs.map(() => 0);
  switch (s.type) {
    case 'sma': return { out: [sma(vals, v[0]!)], shift: none };
    case 'ema': return { out: [ema(vals, v[0]!)], shift: none };
    case 'wma': return { out: [wma(vals, v[0]!)], shift: none };
    case 'bb': { const r = bollinger(vals, v[0]!, v[1]!); return { out: [r.mid, r.upper, r.lower], shift: none }; }
    case 'vwap': return { out: [vwap(bars, vals)], shift: none };
    case 'rsi': return { out: [rsiCalc(vals, v[0]!)], shift: none };
    case 'macd': { const r = macdCalc(vals, v[0]!, v[1]!, v[2]!); return { out: [r.hist, r.line, r.signal], shift: none }; }
    case 'stoch': return { out: stoch(bars, v[0]!, v[1]!, v[2]!), shift: none };
    case 'stochrsi': return { out: stochRsi(vals, v[0]!, v[1]!, v[2]!, v[3]!), shift: none };
    case 'atr': return { out: [atr(bars, v[0]!)], shift: none };
    case 'adx': return { out: adx(bars, v[0]!, v[1]!), shift: none };
    case 'cci': return { out: [cci(vals, v[0]!)], shift: none };
    case 'willr': return { out: [willr(bars, v[0]!)], shift: none };
    case 'ichimoku': { const k = v[3]! - 1; return { out: ichimoku(bars, v[0]!, v[1]!, v[2]!), shift: [0, 0, -k, k, k] }; }
    case 'psar': return { out: [psar(bars, v[0]!, v[1]!, v[2]!)], shift: none };
    case 'supertrend': return { out: supertrend(bars, v[0]!, v[1]!), shift: none };
    case 'volume': { const vol = bars.map((b) => b.v); return { out: [vol, sma(vol, v[0]!)], shift: none }; }
    case 'obv': return { out: [obv(bars)], shift: none };
    case 'mfi': return { out: [mfi(bars, v[0]!)], shift: none };
    case 'pivfib': return { out: pivots(bars, tf, 'fib'), shift: none };
    case 'pivstd': return { out: pivots(bars, tf, 'std'), shift: none };
    case 'donchian': return { out: donchian(bars, v[0]!), shift: none };
    case 'keltner': return { out: keltner(bars, v[0]!, v[1]!, v[2]!), shift: none };
  }
}
/** Studies that need the source's volume (none from a source without it: they show a note instead). */
export const NEEDS_VOLUME = new Set<StudyType>(['vwap', 'volume', 'obv', 'mfi']);

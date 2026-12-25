// Helogen Script: the small chart-script language behind the terminal's { } editor (owner's screenshot 2026-12-13).
// It reads like Pine Script (//@version, indicator(), open/high/low/close with [n] history, ta.sma …, plot, plotshape,
// hline), but it is our own, much smaller language and it says so: anything it does not know is an error with its line
// number, never ignored silently.
//
// Safety: the code is parsed and run by this file only. There is no eval, no Function, no imports, no network, no
// loops, no access to the page or to storage: a script can only read the bars on the chart and return lines and marks
// to draw. Size, depth and work are capped, so a script cannot hang the page. Colours are checked to be plain hex.
// Pure (no React, no DOM), tested on its own.

export type Value = number | boolean | string | null;
export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }
export interface ScriptError { line: number; msg: string }
export type ShapeStyle = 'triangleup' | 'triangledown' | 'circle' | 'xcross' | 'arrowup' | 'arrowdown' | 'labelup' | 'labeldown' | 'square' | 'diamond';
export interface PlotOut { title: string; color: string; width: number; values: (number | null)[] }
export interface ShapeOut { title: string; color: string; location: 'above' | 'below'; style: ShapeStyle; text: string; on: boolean[] }
export interface HlineOut { title: string; color: string; price: number }
export interface ScriptOut { title: string; overlay: boolean; plots: PlotOut[]; shapes: ShapeOut[]; hlines: HlineOut[] }

export const SCRIPT_LIMITS = { chars: 8_000, lines: 300, statements: 120, outputs: 12, depth: 40, bars: 3_000, work: 3_000_000, len: 500 } as const;

export const DEFAULT_SCRIPT = `//@version=5
indicator("CRT Indicator", overlay=true)

c1_open  = open[1]
c1_high  = high[1]
c1_low   = low[1]
c1_close = close[1]

c2_open  = open
c2_high  = high
c2_low   = low
c2_close = close

c1_bull = c1_close > c1_open
c1_bear = c1_close < c1_open
c2_bull = c2_close > c2_open
c2_bear = c2_close < c2_open

bearish_crt = c1_bull and c2_bear and (c2_high > c1_high and c2_close < c1_high)
bullish_crt = c1_bear and c2_bull and (c2_low < c1_low and c2_close > c1_low)

plotshape(bearish_crt, title="Bearish CRT", location=location.abovebar, color=color.red, style=shape.triangledown)
plotshape(bullish_crt, title="Bullish CRT", location=location.belowbar, color=color.green, style=shape.triangleup)
`;

/* ---------------- constants ---------------- */
const COLORS: Record<string, string> = {
  red: '#F23645', green: '#089981', blue: '#2962FF', orange: '#FF9800', yellow: '#FFEB3B', purple: '#9C27B0', white: '#FFFFFF',
  gray: '#787B86', teal: '#00897B', aqua: '#00BCD4', lime: '#00E676', maroon: '#880E4F', navy: '#311B92', fuchsia: '#E040FB',
  silver: '#B2B5BE', black: '#363A45', olive: '#808000',
};
const SHAPES: readonly ShapeStyle[] = ['triangleup', 'triangledown', 'circle', 'xcross', 'arrowup', 'arrowdown', 'labelup', 'labeldown', 'square', 'diamond'];
const HEX = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const BUILTIN_SERIES = new Set(['open', 'high', 'low', 'close', 'volume', 'bar_index', 'hl2', 'hlc3', 'ohlc4', 'time']);
const RESERVED = new Set([...BUILTIN_SERIES, 'and', 'or', 'not', 'true', 'false', 'na', 'if', 'for', 'while', 'var', 'varip']);

/** A namespaced constant ("color.red", "location.abovebar", "shape.circle", "size.small"), or undefined. */
function constant(name: string): Value | undefined {
  const [ns, key, more] = name.split('.');
  if (more !== undefined || !key) return undefined;
  if (ns === 'color') return COLORS[key];
  if (ns === 'location') return key === 'abovebar' || key === 'belowbar' ? key : undefined;
  if (ns === 'shape') return (SHAPES as readonly string[]).includes(key) ? key : undefined;
  if (ns === 'size') return ['auto', 'tiny', 'small', 'normal', 'large', 'huge'].includes(key) ? key : undefined;
  if (ns === 'plot' || ns === 'hline') return /^style_[a-z]+$/.test(key) ? key : undefined;
  return undefined;
}

/* ---------------- tokens ---------------- */
type Tok = { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'id'; v: string } | { k: 'op'; v: string } | { k: 'end' };
const OPS = ['>=', '<=', '==', '!=', ':=', '+', '-', '*', '/', '%', '>', '<', '=', '?', ':', '(', ')', '[', ']', ','];

class Fail extends Error { constructor(public line: number, msg: string) { super(msg); } }

function lex(src: string, line: number): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') break; // comment to the end of the line
    if (/[0-9.]/.test(ch) && /[0-9]/.test(src[i + (ch === '.' ? 1 : 0)] ?? '')) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i))!;
      out.push({ k: 'num', v: Number(m[0]) }); i += m[0].length; continue;
    }
    if (ch === '"' || ch === "'") {
      const close = src.indexOf(ch, i + 1);
      if (close < 0) throw new Fail(line, 'Text is not closed with a quote.');
      const v = src.slice(i + 1, close);
      if (v.length > 80) throw new Fail(line, 'Text is longer than 80 characters.');
      out.push({ k: 'str', v }); i = close + 1; continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0] }); i += m[0].length; continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Fail(line, `Unexpected character "${ch}".`);
    out.push({ k: 'op', v: op }); i += op.length;
  }
  out.push({ k: 'end' });
  return out;
}

/* ---------------- syntax tree ---------------- */
export type Expr =
  | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'bool'; v: boolean } | { k: 'na' }
  | { k: 'id'; name: string } | { k: 'idx'; name: string; at: Expr }
  | { k: 'un'; op: '-' | 'not'; e: Expr } | { k: 'bin'; op: string; a: Expr; b: Expr } | { k: 'tern'; c: Expr; a: Expr; b: Expr }
  | { k: 'call'; fn: string; args: Expr[]; named: Record<string, Expr>; id: number };
export type Stmt = { k: 'assign'; name: string; e: Expr; line: number } | { k: 'out'; call: Extract<Expr, { k: 'call' }>; line: number };
export interface Program { stmts: Stmt[]; calls: number }

const PREC: Record<string, number> = { or: 2, and: 3, '==': 5, '!=': 5, '>': 5, '<': 5, '>=': 5, '<=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 };

class Parser {
  i = 0;
  depth = 0;
  constructor(private toks: Tok[], private line: number, private ids: { n: number }) {}
  peek() { return this.toks[this.i]!; }
  next() { return this.toks[this.i++]!; }
  isOp(v: string) { const t = this.peek(); return t.k === 'op' && t.v === v; }
  want(v: string) { if (!this.isOp(v)) throw new Fail(this.line, `Expected "${v}".`); this.i++; }
  binOp(): string | null {
    const t = this.peek();
    if (t.k === 'op' && PREC[t.v] !== undefined) return t.v;
    if (t.k === 'id' && (t.v === 'and' || t.v === 'or')) return t.v;
    return null;
  }
  expr(min = 0): Expr {
    if (++this.depth > SCRIPT_LIMITS.depth) throw new Fail(this.line, 'The expression is nested too deeply.');
    let left = this.unary();
    for (;;) {
      const op = this.binOp();
      if (!op || PREC[op]! <= min) break;
      this.i++;
      left = { k: 'bin', op, a: left, b: this.expr(PREC[op]) };
    }
    if (min === 0 && this.isOp('?')) {
      this.i++;
      const a = this.expr(0);
      this.want(':');
      left = { k: 'tern', c: left, a, b: this.expr(0) };
    }
    this.depth--;
    return left;
  }
  unary(): Expr {
    const t = this.peek();
    if (t.k === 'op' && t.v === '-') { this.i++; return { k: 'un', op: '-', e: this.unary() }; }
    if (t.k === 'op' && t.v === '+') { this.i++; return this.unary(); }
    if (t.k === 'id' && t.v === 'not') { this.i++; return { k: 'un', op: 'not', e: this.expr(4) }; }
    return this.primary();
  }
  primary(): Expr {
    const t = this.next();
    if (t.k === 'num') return { k: 'num', v: t.v };
    if (t.k === 'str') return { k: 'str', v: t.v };
    if (t.k === 'op' && t.v === '(') { const e = this.expr(0); this.want(')'); return e; }
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'bool', v: t.v === 'true' };
      if (t.v === 'na' && !this.isOp('(')) return { k: 'na' };
      if (this.isOp('(')) return this.call(t.v);
      if (this.isOp('[')) {
        if (t.v.includes('.')) throw new Fail(this.line, `"${t.v}" has no history.`);
        this.i++;
        const at = this.expr(0);
        this.want(']');
        return { k: 'idx', name: t.v, at };
      }
      return { k: 'id', name: t.v };
    }
    if (t.k === 'end') throw new Fail(this.line, 'The line ends too early.');
    throw new Fail(this.line, `Unexpected "${t.v}".`);
  }
  call(fn: string): Extract<Expr, { k: 'call' }> {
    this.want('(');
    const args: Expr[] = [];
    const named: Record<string, Expr> = {};
    if (!this.isOp(')')) {
      for (;;) {
        const t = this.peek(), n = this.toks[this.i + 1];
        if (t.k === 'id' && n?.k === 'op' && n.v === '=') {
          if (named[t.v]) throw new Fail(this.line, `"${t.v}" is given twice.`);
          this.i += 2;
          named[t.v] = this.expr(0);
        } else {
          if (Object.keys(named).length) throw new Fail(this.line, 'Plain values must come before named ones.');
          args.push(this.expr(0));
        }
        if (this.isOp(',')) { this.i++; continue; }
        break;
      }
    }
    this.want(')');
    return { k: 'call', fn, args, named, id: this.ids.n++ };
  }
}

/* ---------------- functions ---------------- */
type Spec = { min: number; max: number; named: readonly string[] };
const SERIES_FN: Record<string, Spec> = {
  'ta.sma': { min: 2, max: 2, named: [] }, 'ta.ema': { min: 2, max: 2, named: [] }, 'ta.rma': { min: 2, max: 2, named: [] },
  'ta.wma': { min: 2, max: 2, named: [] }, 'ta.rsi': { min: 2, max: 2, named: [] }, 'ta.stdev': { min: 2, max: 2, named: [] },
  'ta.highest': { min: 2, max: 2, named: [] }, 'ta.lowest': { min: 2, max: 2, named: [] }, 'ta.change': { min: 1, max: 2, named: [] },
  'ta.crossover': { min: 2, max: 2, named: [] }, 'ta.crossunder': { min: 2, max: 2, named: [] }, 'ta.cross': { min: 2, max: 2, named: [] },
  'ta.tr': { min: 0, max: 0, named: [] }, 'ta.atr': { min: 1, max: 1, named: [] },
  'math.abs': { min: 1, max: 1, named: [] }, 'math.max': { min: 2, max: 2, named: [] }, 'math.min': { min: 2, max: 2, named: [] },
  'math.round': { min: 1, max: 2, named: [] }, 'math.sqrt': { min: 1, max: 1, named: [] }, 'math.log': { min: 1, max: 1, named: [] },
  'math.pow': { min: 2, max: 2, named: [] }, 'math.sign': { min: 1, max: 1, named: [] },
  nz: { min: 1, max: 2, named: [] }, na: { min: 1, max: 1, named: [] }, 'color.new': { min: 2, max: 2, named: [] },
};
const OUT_FN: Record<string, Spec> = {
  indicator: { min: 1, max: 1, named: ['title', 'shorttitle', 'overlay', 'precision', 'max_labels_count'] },
  study: { min: 1, max: 1, named: ['title', 'shorttitle', 'overlay', 'precision'] },
  plot: { min: 1, max: 2, named: ['series', 'title', 'color', 'linewidth', 'style', 'display', 'offset'] },
  plotshape: { min: 1, max: 2, named: ['series', 'title', 'location', 'color', 'style', 'text', 'size', 'textcolor', 'display', 'offset'] },
  hline: { min: 1, max: 2, named: ['price', 'title', 'color', 'linestyle', 'linewidth', 'display'] },
};
const NEEDS_LEN = new Set(['ta.sma', 'ta.ema', 'ta.rma', 'ta.wma', 'ta.rsi', 'ta.stdev', 'ta.highest', 'ta.lowest', 'ta.atr']);

function checkCall(c: Extract<Expr, { k: 'call' }>, line: number, top: boolean) {
  const spec = (top ? OUT_FN[c.fn] : undefined) ?? SERIES_FN[c.fn];
  if (!spec) {
    if (OUT_FN[c.fn]) throw new Fail(line, `${c.fn}() must be on its own line.`);
    throw new Fail(line, `Unknown function "${c.fn}". Helogen Script knows: ${[...Object.keys(OUT_FN), ...Object.keys(SERIES_FN)].join(', ')}.`);
  }
  if (c.args.length < (top && OUT_FN[c.fn] ? 0 : spec.min) || c.args.length > spec.max) throw new Fail(line, `${c.fn}() takes ${spec.min === spec.max ? spec.min : `${spec.min} to ${spec.max}`} values.`);
  for (const k of Object.keys(c.named)) if (!spec.named.includes(k)) throw new Fail(line, `${c.fn}() has no "${k}".`);
}

function walk(e: Expr, line: number, known: ReadonlySet<string>) {
  switch (e.k) {
    case 'id':
      if (BUILTIN_SERIES.has(e.name) || known.has(e.name)) return;
      if (e.name.includes('.')) { if (constant(e.name) === undefined) throw new Fail(line, `Unknown name "${e.name}".`); return; }
      throw new Fail(line, `"${e.name}" is used before it is set.`);
    case 'idx':
      if (!BUILTIN_SERIES.has(e.name) && !known.has(e.name)) throw new Fail(line, `"${e.name}" is used before it is set.`);
      walk(e.at, line, known); return;
    case 'un': walk(e.e, line, known); return;
    case 'bin': walk(e.a, line, known); walk(e.b, line, known); return;
    case 'tern': walk(e.c, line, known); walk(e.a, line, known); walk(e.b, line, known); return;
    case 'call':
      checkCall(e, line, false);
      for (const a of e.args) walk(a, line, known);
      return;
    default: return;
  }
}

/** Parse and check a script. Errors carry their line number (1-based). */
export function compile(code: string): { ok: true; prog: Program } | { ok: false; errors: ScriptError[] } {
  if (typeof code !== 'string') return { ok: false, errors: [{ line: 1, msg: 'No script.' }] };
  if (code.length > SCRIPT_LIMITS.chars) return { ok: false, errors: [{ line: 1, msg: `The script is longer than ${SCRIPT_LIMITS.chars} characters.` }] };
  const rows = code.replace(/\r\n?/g, '\n').split('\n');
  if (rows.length > SCRIPT_LIMITS.lines) return { ok: false, errors: [{ line: SCRIPT_LIMITS.lines + 1, msg: `The script is longer than ${SCRIPT_LIMITS.lines} lines.` }] };
  const errors: ScriptError[] = [];
  const stmts: Stmt[] = [];
  const known = new Set<string>();
  const ids = { n: 0 };
  let outputs = 0;
  let header = false;
  for (let r = 0; r < rows.length; r++) {
    const line = r + 1;
    let text = rows[r]!;
    if (/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/.test(text)) { errors.push({ line, msg: 'Hidden control characters are not allowed.' }); continue; }
    try {
      let toks = lex(text, line);
      if (toks.length === 1) continue; // blank or comment
      // A line with an open bracket goes on to the next lines until it closes.
      const open = () => toks.reduce((n, t) => n + (t.k === 'op' ? (t.v === '(' || t.v === '[' ? 1 : t.v === ')' || t.v === ']' ? -1 : 0) : 0), 0);
      while (open() > 0 && r + 1 < rows.length) { r++; text += ' ' + rows[r]!; toks = lex(text, line); }
      if (stmts.length >= SCRIPT_LIMITS.statements) throw new Fail(line, `More than ${SCRIPT_LIMITS.statements} statements.`);
      const t0 = toks[0]!, t1 = toks[1]!;
      if (t0.k === 'id' && t1.k === 'op' && (t1.v === '=' || t1.v === ':=')) {
        const name = t0.v;
        if (!NAME.test(name) || RESERVED.has(name) || name.includes('.')) throw new Fail(line, `"${name}" cannot be used as a name.`);
        if (t1.v === ':=' && !known.has(name)) throw new Fail(line, `"${name}" must be set with "=" first.`);
        const p = new Parser(toks, line, ids);
        p.i = 2;
        const e = p.expr(0);
        if (p.peek().k !== 'end') throw new Fail(line, 'Unexpected text at the end of the line.');
        walk(e, line, new Set([...known, ...(t1.v === ':=' ? [name] : [])]));
        known.add(name);
        stmts.push({ k: 'assign', name, e, line });
        continue;
      }
      const p = new Parser(toks, line, ids);
      const e = p.expr(0);
      if (p.peek().k !== 'end') throw new Fail(line, 'Unexpected text at the end of the line.');
      if (e.k !== 'call' || !OUT_FN[e.fn]) throw new Fail(line, 'A line must set a name (x = …) or call indicator, plot, plotshape or hline.');
      checkCall(e, line, true);
      for (const a of [...e.args, ...Object.values(e.named)]) walk(a, line, known);
      if (e.fn === 'indicator' || e.fn === 'study') { if (header) throw new Fail(line, 'indicator() is given twice.'); header = true; }
      else if (++outputs > SCRIPT_LIMITS.outputs) throw new Fail(line, `More than ${SCRIPT_LIMITS.outputs} plots.`);
      stmts.push({ k: 'out', call: e, line });
    } catch (err) {
      if (err instanceof Fail) errors.push({ line: err.line, msg: err.message });
      else errors.push({ line, msg: 'This line could not be read.' });
    }
  }
  if (!errors.length && !header) errors.push({ line: 1, msg: 'Start with indicator("Name").' });
  if (!errors.length && !outputs) errors.push({ line: rows.length, msg: 'Nothing to draw: add plot, plotshape or hline.' });
  return errors.length ? { ok: false, errors: errors.slice(0, 20) } : { ok: true, prog: { stmts, calls: ids.n } };
}

/* ---------------- run ---------------- */
const isNum = (v: Value): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: Value): number | null => (isNum(v) ? v : typeof v === 'boolean' ? (v ? 1 : 0) : null);
const truthy = (v: Value) => (typeof v === 'boolean' ? v : isNum(v) ? v !== 0 : false);
const fin = (v: number): number | null => (Number.isFinite(v) ? v : null);

function colorOf(v: Value, fallback: string, line: number): string {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string' && HEX.test(v)) return v.toUpperCase();
  throw new Fail(line, 'A colour must be color.red, color.new(…) or "#RRGGBB".');
}

/** Runs a checked script over the bars (oldest first). Returns what to draw, or the first error. */
export function run(prog: Program, input: readonly Bar[]): { ok: true; out: ScriptOut } | { ok: false; error: ScriptError } {
  const bars = input.slice(-SCRIPT_LIMITS.bars);
  const n = bars.length;
  const vars = new Map<string, Value[]>();
  const state: Value[][] = Array.from({ length: prog.calls }, () => []);
  const aux: number[][] = Array.from({ length: prog.calls }, () => []); // ema / rma running values
  const extra: Value[][] = Array.from({ length: prog.calls }, () => []); // second series for cross
  let work = 0;
  const out: ScriptOut = { title: 'Script', overlay: true, plots: [], shapes: [], hlines: [] };
  const plotsBy = new Map<number, PlotOut>();
  const shapesBy = new Map<number, ShapeOut>();

  const builtin = (name: string, i: number): Value => {
    const b = bars[i];
    if (!b) return null;
    switch (name) {
      case 'open': return b.o; case 'high': return b.h; case 'low': return b.l; case 'close': return b.c;
      case 'volume': return b.v; case 'bar_index': return i; case 'time': return b.t;
      case 'hl2': return (b.h + b.l) / 2; case 'hlc3': return (b.h + b.l + b.c) / 3; case 'ohlc4': return (b.o + b.h + b.l + b.c) / 4;
      default: return null;
    }
  };
  const lenOf = (v: Value, line: number): number => {
    if (!isNum(v) || !Number.isInteger(v) || v < 1 || v > SCRIPT_LIMITS.len) throw new Fail(line, `A length must be a whole number from 1 to ${SCRIPT_LIMITS.len}.`);
    return v;
  };
  const lastN = (arr: Value[], len: number): number[] | null => {
    if (arr.length < len) return null;
    const outN: number[] = [];
    for (let j = arr.length - len; j < arr.length; j++) { const x = arr[j]!; if (!isNum(x)) return null; outN.push(x); }
    return outN;
  };

  const ev = (e: Expr, i: number, line: number): Value => {
    if (++work > SCRIPT_LIMITS.work) throw new Fail(line, 'The script does too much work for this many bars.');
    switch (e.k) {
      case 'num': return e.v;
      case 'str': return e.v;
      case 'bool': return e.v;
      case 'na': return null;
      case 'id': {
        if (vars.has(e.name)) return vars.get(e.name)![i] ?? null;
        if (BUILTIN_SERIES.has(e.name)) return builtin(e.name, i);
        return constant(e.name) ?? null;
      }
      case 'idx': {
        const back = ev(e.at, i, line);
        if (!isNum(back) || !Number.isInteger(back) || back < 0 || back > 5_000) throw new Fail(line, 'History [n] needs a whole number of bars back.');
        const j = i - back;
        if (j < 0) return null;
        return vars.has(e.name) ? vars.get(e.name)![j] ?? null : builtin(e.name, j);
      }
      case 'un': {
        const v = ev(e.e, i, line);
        if (e.op === 'not') return !truthy(v);
        const x = num(v);
        return x === null ? null : -x;
      }
      case 'bin': {
        const a = ev(e.a, i, line), b = ev(e.b, i, line);
        if (e.op === 'and') return truthy(a) && truthy(b);
        if (e.op === 'or') return truthy(a) || truthy(b);
        if (e.op === '==' || e.op === '!=') {
          if (a === null || b === null) return false;
          const same = typeof a === typeof b ? a === b : num(a) === num(b);
          return e.op === '==' ? same : !same;
        }
        const x = num(a), y = num(b);
        if (x === null || y === null) return e.op === '+' || e.op === '-' || e.op === '*' || e.op === '/' || e.op === '%' ? null : false;
        switch (e.op) {
          case '+': return fin(x + y); case '-': return fin(x - y); case '*': return fin(x * y);
          case '/': return y === 0 ? null : fin(x / y); case '%': return y === 0 ? null : fin(x % y);
          case '>': return x > y; case '<': return x < y; case '>=': return x >= y; case '<=': return x <= y;
        }
        return null;
      }
      case 'tern': {
        // Both sides are worked out every bar, so functions with history stay in step (as in Pine).
        const c = ev(e.c, i, line), a = ev(e.a, i, line), b = ev(e.b, i, line);
        return truthy(c) ? a : b;
      }
      case 'call': return callFn(e, i, line);
    }
  };

  const callFn = (c: Extract<Expr, { k: 'call' }>, i: number, line: number): Value => {
    const args = c.args.map((a) => ev(a, i, line));
    const st = state[c.id]!;
    const len = NEEDS_LEN.has(c.fn) ? lenOf(args[c.fn === 'ta.atr' ? 0 : 1] ?? null, line) : 0;
    const push = (v: Value) => { st.push(v); if (st.length > SCRIPT_LIMITS.len + 2) st.shift(); };
    switch (c.fn) {
      case 'ta.sma': { push(args[0]!); const w = lastN(st, len); return w ? w.reduce((s, x) => s + x, 0) / len : null; }
      case 'ta.wma': { push(args[0]!); const w = lastN(st, len); if (!w) return null; let s = 0; w.forEach((x, j) => { s += x * (j + 1); }); return s / ((len * (len + 1)) / 2); }
      case 'ta.stdev': { push(args[0]!); const w = lastN(st, len); if (!w) return null; const m = w.reduce((s, x) => s + x, 0) / len; return Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / len); }
      case 'ta.highest': { push(args[0]!); const w = lastN(st, len); return w ? Math.max(...w) : null; }
      case 'ta.lowest': { push(args[0]!); const w = lastN(st, len); return w ? Math.min(...w) : null; }
      case 'ta.ema': case 'ta.rma': {
        const x = num(args[0]!);
        const a = aux[c.id]!;
        const alpha = c.fn === 'ta.ema' ? 2 / (len + 1) : 1 / len;
        if (x === null) return a.length ? a[0]! : null;
        push(x);
        if (!a.length) { const w = lastN(st, len); if (!w) return null; a[0] = w.reduce((s, v) => s + v, 0) / len; return a[0]; }
        a[0] = alpha * x + (1 - alpha) * a[0]!;
        return a[0];
      }
      case 'ta.rsi': {
        const x = num(args[0]!);
        const a = aux[c.id]!; // [prev, avgGain, avgLoss, count]
        if (x === null) return null;
        if (!a.length) { a.push(x, 0, 0, 0); return null; }
        const d = x - a[0]!; a[0] = x;
        const g = Math.max(d, 0), l = Math.max(-d, 0);
        a[3]!++;
        if (a[3]! <= len) { a[1] = a[1]! + g / len; a[2] = a[2]! + l / len; if (a[3]! < len) return null; }
        else { a[1] = (a[1]! * (len - 1) + g) / len; a[2] = (a[2]! * (len - 1) + l) / len; }
        return a[2] === 0 ? 100 : 100 - 100 / (1 + a[1]! / a[2]!);
      }
      case 'ta.change': {
        const back = args[1] === undefined ? 1 : args[1];
        if (!isNum(back) || !Number.isInteger(back) || back < 1 || back > SCRIPT_LIMITS.len) throw new Fail(line, 'ta.change needs a whole number of bars back.');
        push(args[0]!);
        const j = st.length - 1 - back;
        const now = num(args[0]!), was = j >= 0 ? num(st[j]!) : null;
        return now === null || was === null ? null : now - was;
      }
      case 'ta.crossover': case 'ta.crossunder': case 'ta.cross': {
        const ex = extra[c.id]!;
        const a1 = num(args[0]!), b1 = num(args[1]!), a0 = st.length ? num(st[st.length - 1]!) : null, b0 = ex.length ? num(ex[ex.length - 1]!) : null;
        push(args[0]!); ex.push(args[1]!); if (ex.length > 2) ex.shift();
        if (a1 === null || b1 === null || a0 === null || b0 === null) return false;
        const up = a1 > b1 && a0 <= b0, down = a1 < b1 && a0 >= b0;
        return c.fn === 'ta.crossover' ? up : c.fn === 'ta.crossunder' ? down : up || down;
      }
      case 'ta.tr': case 'ta.atr': {
        const b = bars[i]!, p = bars[i - 1];
        const tr = p ? Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c)) : b.h - b.l;
        if (c.fn === 'ta.tr') return tr;
        const a = aux[c.id]!;
        push(tr);
        if (!a.length) { const w = lastN(st, len); if (!w) return null; a[0] = w.reduce((s, v) => s + v, 0) / len; return a[0]; }
        a[0] = (a[0]! * (len - 1) + tr) / len;
        return a[0];
      }
      case 'math.abs': { const x = num(args[0]!); return x === null ? null : Math.abs(x); }
      case 'math.max': { const x = num(args[0]!), y = num(args[1]!); return x === null || y === null ? null : Math.max(x, y); }
      case 'math.min': { const x = num(args[0]!), y = num(args[1]!); return x === null || y === null ? null : Math.min(x, y); }
      case 'math.round': {
        const x = num(args[0]!), p = args[1] === undefined ? 0 : num(args[1]!);
        if (x === null || p === null || !Number.isInteger(p) || p < 0 || p > 10) return null;
        return Math.round(x * 10 ** p) / 10 ** p;
      }
      case 'math.sqrt': { const x = num(args[0]!); return x === null || x < 0 ? null : Math.sqrt(x); }
      case 'math.log': { const x = num(args[0]!); return x === null || x <= 0 ? null : Math.log(x); }
      case 'math.pow': { const x = num(args[0]!), y = num(args[1]!); return x === null || y === null ? null : fin(x ** y); }
      case 'math.sign': { const x = num(args[0]!); return x === null ? null : Math.sign(x); }
      case 'nz': { const v = args[0]!; return v === null || (typeof v === 'number' && !Number.isFinite(v)) ? (args[1] ?? 0) : v; }
      case 'na': return args[0] === null;
      case 'color.new': {
        const base = colorOf(args[0]!, '#FFFFFF', line).slice(0, 7);
        const tr = num(args[1]!);
        if (tr === null || tr < 0 || tr > 100) throw new Fail(line, 'color.new needs a transparency from 0 to 100.');
        return base + Math.round(255 * (1 - tr / 100)).toString(16).padStart(2, '0').toUpperCase();
      }
    }
    throw new Fail(line, `Unknown function "${c.fn}".`);
  };

  const arg = (c: Extract<Expr, { k: 'call' }>, pos: number, name: string, i: number, line: number): Value => {
    const e = c.named[name] ?? c.args[pos];
    return e ? ev(e, i, line) : null;
  };
  const text = (v: Value, fallback: string) => (typeof v === 'string' ? v.slice(0, 80) : fallback);

  try {
    for (const s of prog.stmts) if (s.k === 'assign' && !vars.has(s.name)) vars.set(s.name, new Array<Value>(n).fill(null));
    for (let i = 0; i < n; i++) {
      for (const s of prog.stmts) {
        if (s.k === 'assign') { vars.get(s.name)![i] = ev(s.e, i, s.line); continue; }
        const c = s.call;
        if (c.fn === 'indicator' || c.fn === 'study') {
          if (i === 0) {
            out.title = text(arg(c, 0, 'title', i, s.line), 'Script');
            const ov = c.named.overlay ? ev(c.named.overlay, i, s.line) : true;
            out.overlay = ov !== false;
          }
          continue;
        }
        if (c.fn === 'plot') {
          let p = plotsBy.get(c.id);
          if (!p) {
            p = { title: text(arg(c, 1, 'title', i, s.line), `Plot ${plotsBy.size + 1}`), color: colorOf(arg(c, -1, 'color', i, s.line), '#2962FF', s.line),
              width: Math.max(1, Math.min(4, num(arg(c, -1, 'linewidth', i, s.line)) ?? 1)), values: new Array<number | null>(n).fill(null) };
            plotsBy.set(c.id, p);
          }
          p.values[i] = num(arg(c, 0, 'series', i, s.line));
          continue;
        }
        if (c.fn === 'plotshape') {
          let sh = shapesBy.get(c.id);
          if (!sh) {
            const loc = arg(c, -1, 'location', i, s.line);
            const style = arg(c, -1, 'style', i, s.line);
            if (style !== null && !(SHAPES as readonly Value[]).includes(style)) throw new Fail(s.line, 'style must be a shape.… value.');
            if (loc !== null && loc !== 'abovebar' && loc !== 'belowbar') throw new Fail(s.line, 'location must be location.abovebar or location.belowbar.');
            sh = { title: text(arg(c, 1, 'title', i, s.line), `Shape ${shapesBy.size + 1}`), color: colorOf(arg(c, -1, 'color', i, s.line), '#2962FF', s.line),
              location: loc === 'belowbar' ? 'below' : 'above', style: (style as ShapeStyle | null) ?? 'xcross', text: text(arg(c, -1, 'text', i, s.line), ''), on: new Array<boolean>(n).fill(false) };
            shapesBy.set(c.id, sh);
          }
          sh.on[i] = truthy(arg(c, 0, 'series', i, s.line));
          continue;
        }
        if (c.fn === 'hline' && i === 0) {
          const price = num(arg(c, 0, 'price', i, s.line));
          if (price === null) throw new Fail(s.line, 'hline needs a price.');
          out.hlines.push({ title: text(arg(c, 1, 'title', i, s.line), 'Line'), color: colorOf(arg(c, -1, 'color', i, s.line), '#787B86', s.line), price });
        }
      }
    }
  } catch (err) {
    if (err instanceof Fail) return { ok: false, error: { line: err.line, msg: err.message } };
    return { ok: false, error: { line: 1, msg: 'The script stopped with an error.' } };
  }
  out.plots = [...plotsBy.values()];
  out.shapes = [...shapesBy.values()];
  return { ok: true, out };
}

/* ---------------- saved scripts (this browser) ---------------- */
export interface SavedScript { id: string; name: string; code: string; at: number }
export const SCRIPTS_MAX = 10;
const SCRIPT_NAME = /^[\p{L}\p{N} ._()-]{1,40}$/u;
export function isSavedScript(v: unknown): v is SavedScript {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 4) return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && /^[a-z0-9]{6,32}$/.test(o.id) && typeof o.name === 'string' && SCRIPT_NAME.test(o.name)
    && typeof o.code === 'string' && o.code.length <= SCRIPT_LIMITS.chars && typeof o.at === 'number' && Number.isFinite(o.at);
}
export const isSavedScripts = (v: unknown): v is SavedScript[] => Array.isArray(v) && v.length <= SCRIPTS_MAX && v.every(isSavedScript);
/** The indicator("…") title of a script, cleaned for use as a name. */
export function scriptName(code: string): string {
  const m = /indicator\(\s*(?:title\s*=\s*)?["']([^"'\n]{1,60})["']/.exec(code);
  const s = (m?.[1] ?? 'My script').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 40);
  return s || 'My script';
}

/* ---------------- colouring for the editor ---------------- */
export type Piece = { text: string; kind: 'kw' | 'fn' | 'num' | 'str' | 'com' | 'op' | 'id' | 'ns' | 'ws' };
const KW = new Set(['and', 'or', 'not', 'true', 'false', 'na']);
/** Splits one line into coloured pieces for the editor (display only; the parser above is what counts). */
export function highlight(line: string): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    let m: RegExpExecArray | null;
    if (rest.startsWith('//')) { out.push({ text: rest, kind: 'com' }); break; }
    if ((m = /^\s+/.exec(rest))) { out.push({ text: m[0], kind: 'ws' }); i += m[0].length; continue; }
    if ((m = /^("[^"]*"?|'[^']*'?)/.exec(rest))) { out.push({ text: m[0], kind: 'str' }); i += m[0].length; continue; }
    if ((m = /^(\d+\.?\d*|\.\d+)/.exec(rest))) { out.push({ text: m[0], kind: 'num' }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(rest))) {
      const w = m[0];
      const isCall = /^\s*\(/.test(line.slice(i + w.length));
      out.push({ text: w, kind: KW.has(w) ? 'kw' : isCall ? 'fn' : w.includes('.') ? 'ns' : 'id' });
      i += w.length; continue;
    }
    out.push({ text: line[i]!, kind: 'op' }); i++;
  }
  return out;
}

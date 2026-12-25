/**
 * Chart indicators for the Helogen Trade chart: moving average, exponential moving average, Bollinger bands, RSI and
 * MACD, computed in the browser from the real one-minute customer bid bars the chart already has. Display only: no
 * order ever uses these numbers. Each result lines up with the input; bars without enough history give null (never
 * a made-up value), so a line starts only where it is defined.
 */
export type IndicatorId = 'ma' | 'ema' | 'bb' | 'rsi' | 'macd';
export const INDICATORS: readonly IndicatorId[] = ['ma', 'ema', 'bb', 'rsi', 'macd'];
/** Standard settings, shown in each indicator's name. */
export const IND = { ma: 20, ema: 50, bb: { n: 20, k: 2 }, rsi: 14, macd: { fast: 12, slow: 26, signal: 9 } } as const;
export const isIndicatorList = (v: unknown): v is IndicatorId[] =>
  Array.isArray(v) && v.length <= INDICATORS.length && v.every((x) => (INDICATORS as readonly unknown[]).includes(x)) && new Set(v).size === v.length;

type Series = (number | null)[];

/** Simple moving average of the last n values. */
export function sma(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (n < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= n) sum -= values[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Exponential moving average (smoothing 2 / (n + 1)), seeded with the simple average of the first n values. */
export function ema(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (n < 1 || values.length < n) return out;
  const a = 2 / (n + 1);
  let e = 0;
  for (let i = 0; i < n; i++) e += values[i]!;
  e /= n;
  out[n - 1] = e;
  for (let i = n; i < values.length; i++) { e = values[i]! * a + e * (1 - a); out[i] = e; }
  return out;
}

/** Bollinger bands: n-bar simple average, plus and minus k population standard deviations. */
export function bollinger(values: readonly number[], n: number, k: number): { mid: Series; upper: Series; lower: Series } {
  const mid = sma(values, n);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const m = mid[i]!;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (values[j]! - m) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = m + k * sd; lower[i] = m - k * sd;
  }
  return { mid, upper, lower };
}

/** Relative strength index with Wilder's smoothing (0 to 100). */
export function rsi(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (n < 1 || values.length <= n) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) { const d = values[i]! - values[i - 1]!; if (d > 0) gain += d; else loss -= d; }
  gain /= n; loss /= n;
  const val = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[n] = val();
  for (let i = n + 1; i < values.length; i++) {
    const d = values[i]! - values[i - 1]!;
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = val();
  }
  return out;
}

/** MACD line (fast EMA minus slow EMA), its signal line (EMA of the MACD line) and the histogram. */
export function macd(values: readonly number[], fast: number, slow: number, signal: number): { line: Series; signal: Series; hist: Series } {
  const f = ema(values, fast), s = ema(values, slow);
  const line: Series = values.map((_, i) => (f[i] !== null && s[i] !== null ? f[i]! - s[i]! : null));
  const start = line.findIndex((x) => x !== null);
  const sig: Series = new Array(values.length).fill(null);
  if (start >= 0) {
    const tail = ema(line.slice(start) as number[], signal);
    tail.forEach((x, i) => { sig[start + i] = x; });
  }
  const hist: Series = line.map((x, i) => (x !== null && sig[i] !== null ? x - sig[i]! : null));
  return { line, signal: sig, hist };
}

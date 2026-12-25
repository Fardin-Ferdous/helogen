// Small live charts on the Markets page (owner, 2026-12-13: "real time, following the real market"). Pure and tested.
// Points are the real one-minute closes of the customer bid (saved bars plus this process's newest bars), never made
// up; the browser adds the live price as the last point. Fewer than two real points: no chart.

export interface ClosePoint { t: number; c: number }

/** Saved and live one-minute closes joined by minute (the live bar wins), the newest `max`, oldest first. */
export function joinCloses(stored: readonly ClosePoint[], live: readonly ClosePoint[], max = 60): number[] {
  const by = new Map<number, number>();
  for (const p of stored) if (Number.isSafeInteger(p.t) && Number.isFinite(p.c) && p.c > 0) by.set(p.t, p.c);
  for (const p of live) if (Number.isSafeInteger(p.t) && Number.isFinite(p.c) && p.c > 0) by.set(p.t, p.c);
  return [...by.entries()].sort((a, b) => a[0] - b[0]).slice(-Math.max(2, Math.min(240, Math.floor(max)))).map(([, c]) => c);
}

/** An SVG path through the values, scaled into w × h with a small margin; null when there is nothing to draw. */
export function sparkPath(values: readonly number[], w = 96, h = 28, pad = 2): string | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v);
  const span = hi - lo || 1;
  const step = (w - pad * 2) / (v.length - 1);
  return v.map((x, i) => `${i ? 'L' : 'M'}${(pad + i * step).toFixed(1)} ${(hi === lo ? h / 2 : pad + (h - pad * 2) * (1 - (x - lo) / span)).toFixed(1)}`).join('');
}

/** Up, down or flat from the first to the last point. */
export function sparkTrend(values: readonly number[]): 'up' | 'down' | 'flat' {
  if (values.length < 2) return 'flat';
  const a = values[0]!, b = values[values.length - 1]!;
  return b > a ? 'up' : b < a ? 'down' : 'flat';
}

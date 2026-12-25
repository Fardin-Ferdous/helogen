// Bar replay helpers (owner's brief 2026-12-14): the replay is kept as a time, so it stays on the same moment when the
// timeframe changes. Pure: no React, no DOM. Display only, nothing here moves money.

/** Bar replay: how many bars are at or before time ms (sorted by time). */
export function barsUpTo(list: readonly { t: number }[], ms: number): number { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m]!.t <= ms) lo = m + 1; else hi = m; } return lo; }
/** Bar replay: one bar forward (stops at the newest bar). */
export function replayStep<R extends { endT: number | null; playing: boolean }>(r: R, list: readonly { t: number }[]): R {
  if (r.endT === null) return { ...r, playing: false };
  const next = list[barsUpTo(list, r.endT)];
  return next ? { ...r, endT: next.t } : { ...r, playing: false };
}

/** "2026-12-14T09:30" in the customer's local time → ms; null when it is not a real time or in the future. */
export function localInputToMs(v: string, now = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) && ms < now && ms > Date.UTC(1990, 0, 1) ? ms : null;
}


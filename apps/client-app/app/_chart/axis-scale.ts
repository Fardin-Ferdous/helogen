// Axis drag scaling (TradingView-style): pure maths, so it can be tested. Drag distances are clamped, so a wild
// pointer (or a huge number) can never make an empty, upside-down or infinite range.
const LIMIT = 6; // e^±6: at most ~400× in one drag

/** Price scale dragged by `dy` px (down = squeeze, up = stretch), around the middle of `range`. Null = no change. */
export function scalePrice(range: { lo: number; hi: number }, dy: number): { lo: number; hi: number } | null {
  if (!Number.isFinite(dy) || !Number.isFinite(range.lo) || !Number.isFinite(range.hi) || range.hi <= range.lo) return null;
  const f = Math.exp(Math.max(-LIMIT, Math.min(LIMIT, dy * 0.005)));
  const mid = (range.lo + range.hi) / 2, half = ((range.hi - range.lo) / 2) * f;
  return half > 0 && Number.isFinite(half) ? { lo: mid - half, hi: mid + half } : null;
}

/** Bars on screen after the time scale is dragged by `dx` px (right = stretch: fewer bars, left = squeeze: more). */
export function scaleTime(count: number, dx: number, min: number, max: number): number {
  if (!Number.isFinite(count) || count <= 0) return min;
  const f = Number.isFinite(dx) ? Math.exp(Math.max(-LIMIT, Math.min(LIMIT, -dx * 0.005))) : 1;
  return Math.max(min, Math.min(max, count * f));
}

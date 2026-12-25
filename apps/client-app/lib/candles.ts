// Terminal chart bars: the 1.5 s refresh asks only for the newest bars (`since`), and the answer is merged here.

export interface Bar { t: number; o: number; h: number; l: number; c: number }
export const MAX_BARS = 1_440; // one day of 1-minute bars (the stored chart history, migration 0051)
export const HISTORY_MS = MAX_BARS * 60_000;
/** Frames the server groups from the saved bars (1 h, 4 h, 1 day), over the whole saved history (14 days). */
export const SERVER_TFS: readonly number[] = [60, 240, 1_440];
export const LONG_HISTORY_MS = 14 * 86_400_000;

/** Server side: the `tf` query value (minutes) when the server should group, else null (the browser groups 1-minute bars). */
export function tfParam(tf: string | null): number | null {
  if (tf === null || !/^[1-9]\d{1,3}$/.test(tf)) return null;
  const n = Number(tf);
  return SERVER_TFS.includes(n) ? n : null;
}

/** The `since` value for the next request, or null when a full reload is due (nothing yet, or every `fullEvery` ticks). */
export function sinceFor(have: readonly Bar[] | null | undefined, tick: number, fullEvery = 200): number | null {
  const last = have && have.length ? have[have.length - 1] : undefined;
  if (!last || tick % fullEvery === 0) return null;
  return last.t;
}

/** Server side: the `since` query value as a bar time, or null when missing, odd or not positive. */
export function sinceParam(since: string | null): number | null {
  const n = Number(since ?? '');
  return since && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Server side: the bars from `since` on. A missing, odd or non-positive `since` gives every bar. */
export function barsSince<B extends Bar>(bars: readonly B[], since: string | null): B[] {
  const n = sinceParam(since);
  return n === null ? [...bars] : bars.filter((b) => b.t >= n);
}

/** Client side: replace the bars from the first new one on, keep the older ones, cap the length. */
export function mergeBars(old: readonly Bar[], fresh: readonly Bar[]): Bar[] {
  if (!fresh.length) return [...old];
  const from = fresh[0]!.t;
  return [...old.filter((b) => b.t < from), ...fresh].slice(-MAX_BARS);
}

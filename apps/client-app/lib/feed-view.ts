// What the Markets panels show about price health (owner, 2026-12-13: the "Prices are delayed" banner kept coming
// and going). The feed reports "stale" when even one symbol has an old price (oil often does), and the panels used to
// turn that into a page-wide banner saying all price actions were paused, which was not true: only that symbol is.
// Now: one symbol with an old price is marked on its own row (struck through, "Delayed" tag) and nothing else changes.
// A banner shows only when every price is old, the feed is down or the device is offline, and only after GRACE
// bad answers in a row (about 5 seconds), so a short hiccup never flashes it. Nothing is hidden: old prices stay
// struck through the whole time.
export type FeedStatus = 'live' | 'stale' | 'down';
export type Health = 'loading' | 'live' | 'partial' | 'stale' | 'down' | 'offline';
export const GRACE = 5;

/** The health of one answer: 'partial' = some symbols have old prices, 'stale' = all of them do. */
export function answerHealth(s: { status: FeedStatus; quotes: { stale: boolean }[] } | null): Exclude<Health, 'loading'> {
  if (!s) return 'offline';
  if (s.status === 'down' || !s.quotes.length) return 'down';
  const old = s.quotes.filter((q) => q.stale).length;
  return old === 0 ? 'live' : old === s.quotes.length ? 'stale' : 'partial';
}

/** Next state after one answer. `bad` counts whole-feed problems in a row; the shown health changes after GRACE. */
export function nextHealth(prev: { shown: Health; bad: number }, answer: Exclude<Health, 'loading'>): { shown: Health; bad: number } {
  if (answer === 'live' || answer === 'partial') return { shown: answer, bad: 0 };
  const bad = prev.bad + 1;
  if (bad >= GRACE || prev.shown === 'loading') return { shown: prev.shown === 'loading' && bad < GRACE ? 'partial' : answer, bad };
  return { shown: prev.shown, bad };
}

/** Only these get a page-wide banner. */
export const bannerFor = (h: Health): 'stale' | 'down' | 'offline' | null => (h === 'stale' || h === 'down' || h === 'offline' ? h : null);

/**
 * Per symbol: a quote is shown as old only once the server has called it old GRACE answers in a row (about 5 s on
 * top of the server's own limit). Prices are real either way; this stops rows blinking when one fetch is slow.
 * `runs` is updated in place: symbol -> stale answers in a row.
 */
export function steadyQuotes<Q extends { symbol: string; stale: boolean }>(quotes: readonly Q[], runs: Map<string, number>): Q[] {
  const seen = new Set<string>();
  const out = quotes.map((q) => {
    seen.add(q.symbol);
    const n = q.stale ? (runs.get(q.symbol) ?? 0) + 1 : 0;
    runs.set(q.symbol, n);
    return q.stale && n < GRACE ? { ...q, stale: false } : q;
  });
  for (const k of [...runs.keys()]) if (!seen.has(k)) runs.delete(k);
  return out;
}

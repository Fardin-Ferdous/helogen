'use client';
// Home page market data in the browser: one shared list subscription for every component on the page (the terminal
// and the market cards share one request every 10 s), and one chart subscription per chart. Both pause while the tab is
// hidden or the part of the page is off screen, refresh at once when the tab comes back, and keep the last good data on
// a failed refresh (shown as an error only when there is nothing to show). Live and delayed charts refresh every 2 s,
// the others every 15 s.
import { useEffect, useRef, useState } from 'react';

export type MarketCat = 'forex' | 'crypto' | 'commodities' | 'stocks' | 'indices';
export type FeedState = 'live' | 'delayed' | 'closed' | 'unavailable' | 'nokey';
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1D' | '1W' | '1M';
export interface QuoteRow {
  symbol: string; name: string; cat: MarketCat; digits: number; source: 'SiftingIO' | 'Binance';
  state: FeedState; last: number | null; bid: number | null; ask: number | null; changePct: number | null; changeBasis: '24h' | 'day' | null;
  at: number | null; trade: string | null;
}
export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }
export interface ChartAnswer extends QuoteRow { tf: Timeframe; bars: Bar[]; full: boolean }

/* ------------------------------ shared market list ------------------------------ */
type ListState = { rows: QuoteRow[] | null; error: boolean };
const listSubs = new Set<(s: ListState) => void>();
let listState: ListState = { rows: null, error: false };
let listTimer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let lastTry = 0;
let activeCount = 0;
const LIST_EVERY = 10_000;

/** One request at a time (a second caller waits for the running one); a request that hangs counts as failed after 8 s. */
function loadList(): Promise<void> {
  inflight ??= (async () => {
    try {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8_000) : undefined;
      const r = await fetch('/api/public/markets', { cache: 'no-store', signal });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { markets?: QuoteRow[] };
      listState = { rows: Array.isArray(j.markets) ? j.markets : [], error: false };
    } catch {
      listState = { rows: listState.rows, error: true };
    }
    lastTry = Date.now();
    for (const fn of listSubs) fn(listState);
  })().finally(() => { inflight = null; });
  return inflight;
}
/** The next refresh, 10 s after the last one (a part coming and going on screen never pushes it back). */
function scheduleList() {
  if (listTimer) clearTimeout(listTimer);
  listTimer = null;
  if (activeCount <= 0 || document.visibilityState === 'hidden') return;
  listTimer = setTimeout(() => { void loadList().then(scheduleList); }, Math.max(1_000, LIST_EVERY - (Date.now() - lastTry)));
}

/** The latest price of every home page market, shared by every caller on the page. */
export function useMarketList(active: boolean): ListState {
  const [s, setS] = useState<ListState>(listState);
  useEffect(() => {
    listSubs.add(setS);
    return () => { listSubs.delete(setS); };
  }, []);
  useEffect(() => {
    if (!active) return;
    activeCount++;
    // Back on screen with prices older than one refresh: fetch now, so old prices are never shown as live for long.
    if (!listState.rows || Date.now() - lastTry >= LIST_EVERY) void loadList().then(scheduleList); else scheduleList();
    const onVis = () => { if (document.visibilityState === 'visible') void loadList().then(scheduleList); else scheduleList(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { activeCount--; document.removeEventListener('visibilitychange', onVis); scheduleList(); };
  }, [active]);
  return s;
}

/* ------------------------------------ one chart ------------------------------------ */
export type ChartState = { data: ChartAnswer | null; loading: boolean; error: boolean };

/**
 * Candles for one market and frame. The first request gets the whole history; later ones only the newest bar and
 * after (`since`), merged in place. Live and delayed markets refresh every 2 s, others every 15 s.
 */
export function useChart(symbol: string, tf: Timeframe, active: boolean): ChartState & { retry: () => void } {
  const [s, setS] = useState<ChartState>({ data: null, loading: true, error: false });
  const cur = useRef<ChartAnswer | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ctl = new AbortController();
    const key = `${symbol}:${tf}`;
    if (!cur.current || `${cur.current.symbol}:${cur.current.tf}` !== key) { cur.current = null; setS({ data: null, loading: true, error: false }); }
    const tick = async () => {
      if (stop) return;
      if (!active || document.visibilityState === 'hidden') { timer = setTimeout(tick, 1_000); return; }
      const prev = cur.current;
      const lastT = prev?.bars.length ? prev.bars[prev.bars.length - 1]!.t : null;
      const url = `/api/public/markets/chart?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}${lastT ? `&since=${lastT}` : ''}`;
      try {
        const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as ChartAnswer;
        if (stop) return;
        let next: ChartAnswer;
        if (prev && lastT && !j.full) {
          const keep = prev.bars.filter((b) => b.t < (j.bars[0]?.t ?? Infinity));
          next = { ...j, bars: [...keep, ...j.bars].slice(-600) };
        } else next = j;
        cur.current = next;
        setS({ data: next, loading: false, error: false });
      } catch (e) {
        if (stop || (e instanceof DOMException && e.name === 'AbortError')) return;
        setS({ data: cur.current, loading: false, error: true });
      }
      // Live or briefly delayed: every 2 s. Closed, not available or no key: every 15 s.
      const st = cur.current?.state;
      timer = setTimeout(tick, st === 'live' || st === 'delayed' ? 2_000 : 15_000);
    };
    void tick();
    const onVis = () => { if (document.visibilityState === 'visible' && timer) { clearTimeout(timer); timer = null; void tick(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => { stop = true; ctl.abort(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [symbol, tf, active, nonce]);
  return { ...s, retry: () => setNonce((n) => n + 1) };
}

/** True while the element is on (or near) the screen. */
export function useOnScreen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) { setOn(true); return; }
    const io = new IntersectionObserver(([e]) => setOn(Boolean(e?.isIntersecting)), { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, on];
}

/** Online / offline, for the offline state. */
export function useOnline(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(navigator.onLine);
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}

export const CAT_EVENT = 'hm:market-cat';

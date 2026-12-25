'use client';
// Live prices for the signed-in Markets panels: pushed by the server (polls /api/prices only as a fallback) and works out what to show
// about price health (lib/feed-view.ts). When the feed or the device has a lasting problem, the last prices stay on
// screen marked as old; they are never shown as live.
import { useEffect, useRef, useState } from 'react';
import { answerHealth, nextHealth, steadyQuotes, GRACE, type FeedStatus, type Health } from './feed-view';
import { subscribeLivePrices } from './live-prices';

export interface PriceSnapshot<Q extends { symbol: string; stale: boolean }> { status: FeedStatus; quotes: Q[]; asOf: number | null; tradingPaused?: boolean; demoFeed?: boolean }

export function usePrices<Q extends { symbol: string; stale: boolean }>(everyMs: number, onAnswer?: (s: PriceSnapshot<Q>) => void): { snap: PriceSnapshot<Q> | null; health: Health } {
  const [snap, setSnap] = useState<PriceSnapshot<Q> | null>(null);
  const [health, setHealth] = useState<Health>('loading');
  const state = useRef<{ shown: Health; bad: number }>({ shown: 'loading', bad: 0 });
  const runs = useRef(new Map<string, number>());
  const cb = useRef(onAnswer);
  cb.current = onAnswer;

  useEffect(() => {
    const apply = (answer: ReturnType<typeof answerHealth>) => {
      state.current = nextHealth(state.current, answer);
      setHealth(state.current.shown);
    };
    const markOld = () => { if (state.current.bad >= GRACE) setSnap((old) => (old ? { ...old, quotes: old.quotes.map((q) => ({ ...q, stale: true })) } : old)); };
    // Pushed by the server on every change (lib/live-prices.ts); polls every `everyMs` only when the stream cannot be used.
    return subscribeLivePrices<PriceSnapshot<Q>>({
      onSnap(raw) {
        const s = { ...raw, quotes: steadyQuotes(raw.quotes ?? [], runs.current) };
        apply(answerHealth({ status: s.status === 'stale' && !s.quotes.some((q) => q.stale) ? 'live' : s.status, quotes: s.quotes }));
        if (s.quotes?.length) { setSnap(s); cb.current?.(s); }
        else if (state.current.bad >= GRACE) setSnap((old) => (old ? { ...old, status: s.status, tradingPaused: s.tradingPaused, quotes: old.quotes.map((q) => ({ ...q, stale: true })) } : s));
      },
      onBroken() { apply('offline'); markOld(); },
      onSignedOut() { window.location.assign('/login'); },
    }, { pollMs: everyMs });
  }, [everyMs]);

  return { snap, health };
}

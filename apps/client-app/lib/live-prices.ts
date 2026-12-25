'use client';
// Live prices in the browser (owner, 2026-12-14): the server pushes every change over /api/prices/stream
// (Server-Sent Events). When the stream cannot be used (refused, too many tabs, a proxy that buffers), the page
// asks /api/prices every 1.5 s instead and tries the stream again a minute later. A hidden tab closes its stream.
// A line that brings nothing (not even the 15-second ping) for 35 s counts as broken and is opened again.

export interface LiveHandlers<S> {
  /** Every snapshot the server sends (same JSON as GET /api/prices). */
  onSnap(s: S): void;
  /** The line is broken (network down, server gone); prices shown must be marked as old. */
  onBroken(): void;
  /** The user is signed out. */
  onSignedOut(): void;
}

const POLL_MS = 1_500;
const SILENT_MS = 35_000;
const RETRY_STREAM_MS = 60_000;

function openLine<S>(h: LiveHandlers<S>, opts: { pollMs?: number } = {}): () => void {
  let alive = true;
  let es: EventSource | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setTimeout> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let polling = false;
  let failures = 0;

  const clearDog = () => { if (watchdog) clearTimeout(watchdog); watchdog = null; };
  const armDog = () => {
    clearDog();
    watchdog = setTimeout(() => { if (!alive) return; h.onBroken(); closeStream(); openStream(); }, SILENT_MS);
  };
  const closeStream = () => { clearDog(); if (es) { es.onerror = null; es.close(); } es = null; };

  const pollOnce = async () => {
    poll = null;
    if (!alive || !polling) return;
    if (!document.hidden) {
      try {
        const r = await fetch('/api/prices', { cache: 'no-store', credentials: 'same-origin' });
        if (r.status === 401) { h.onSignedOut(); return; }
        const s = (await r.json()) as S;
        if (alive && polling) h.onSnap(s);
      } catch { if (alive) h.onBroken(); }
    }
    if (alive && polling) poll = setTimeout(() => void pollOnce(), opts.pollMs ?? POLL_MS);
  };
  const startPolling = () => {
    if (polling) return;
    polling = true;
    void pollOnce();
    if (retry) clearTimeout(retry);
    retry = setTimeout(() => { retry = null; if (!alive) return; polling = false; if (poll) clearTimeout(poll); poll = null; failures = 0; openStream(); }, RETRY_STREAM_MS);
  };

  function openStream() {
    if (!alive || es || document.hidden || polling) return;
    if (typeof EventSource === 'undefined') { startPolling(); return; }
    const src = new EventSource('/api/prices/stream', { withCredentials: true });
    es = src;
    armDog();
    src.addEventListener('prices', (ev) => {
      armDog(); failures = 0;
      try { h.onSnap(JSON.parse((ev as MessageEvent<string>).data) as S); } catch { /* a broken message is skipped */ }
    });
    src.addEventListener('ping', () => armDog());
    src.onerror = () => {
      if (es !== src) return;
      failures++;
      h.onBroken();
      // Closed for good (refused: signed out, too many tabs, not an event stream) or failing again and again: poll.
      if (src.readyState === EventSource.CLOSED || failures >= 3) {
        closeStream();
        void fetch('/api/prices', { cache: 'no-store', credentials: 'same-origin' }).then((r) => { if (r.status === 401) h.onSignedOut(); else startPolling(); }, () => startPolling());
      }
    };
  }

  const onVis = () => {
    if (document.hidden) { closeStream(); return; }
    if (polling) { if (!poll) void pollOnce(); } else openStream();
  };
  document.addEventListener('visibilitychange', onVis);
  openStream(); // a tab opened in the background opens its stream when it is first shown

  return () => {
    alive = false;
    closeStream();
    if (poll) clearTimeout(poll);
    if (retry) clearTimeout(retry);
    document.removeEventListener('visibilitychange', onVis);
  };
}

// One line per page, shared by every panel that wants prices (the browser allows only a few open connections per
// site, and the server limits streams per user).
const subs = new Set<LiveHandlers<unknown>>();
let closeLine: (() => void) | null = null;
let lastSnap: unknown = null;
export function subscribeLivePrices<S>(h: LiveHandlers<S>, opts: { pollMs?: number } = {}): () => void {
  const handler = h as LiveHandlers<unknown>;
  subs.add(handler);
  if (lastSnap !== null) handler.onSnap(lastSnap); // the newest prices at once
  closeLine ??= openLine<unknown>({
    onSnap: (s) => { lastSnap = s; for (const x of [...subs]) x.onSnap(s); },
    onBroken: () => { lastSnap = null; for (const x of [...subs]) x.onBroken(); },
    onSignedOut: () => { for (const x of [...subs]) x.onSignedOut(); },
  }, opts);
  return () => {
    subs.delete(handler);
    if (!subs.size && closeLine) { closeLine(); closeLine = null; lastSnap = null; }
  };
}

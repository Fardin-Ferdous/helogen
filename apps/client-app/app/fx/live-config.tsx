'use client';
/**
 * Picks up a look, menu or announcement published in the staff panel without a full reload: asks the server for the
 * published stamp every 20 seconds (and when the tab comes back), and when it changed re-renders the page in place
 * (router.refresh keeps what the customer typed and where they are). Never while someone is typing, on the trading
 * terminal or a payment page, or while the tab is hidden: it simply tries again later.
 */
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

const QUIET = ['/terminal', '/pay', '/deposit', '/withdraw', '/transfer'];

export function LiveConfig({ stamp, everyMs = 20_000 }: { stamp: string; everyMs?: number }) {
  const router = useRouter();
  const path = usePathname() || '/';
  const seen = useRef(stamp);
  useEffect(() => { seen.current = stamp; }, [stamp]);
  useEffect(() => {
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible' || QUIET.some((p) => path === p || path.startsWith(`${p}/`))) return;
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return;
      busy = true;
      try {
        const r = await fetch('/api/site-config/stamp', { cache: 'no-store', credentials: 'same-origin' });
        const s = r.ok ? ((await r.json()) as { stamp?: unknown }).stamp : null;
        if (typeof s === 'string' && s !== seen.current) { seen.current = s; router.refresh(); }
      } catch { /* offline: try again next time */ } finally { busy = false; }
    };
    const id = setInterval(() => void check(), everyMs);
    const onVis = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [router, path, everyMs]);
  return null;
}

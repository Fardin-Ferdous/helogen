'use client';
// Picks up a newly published look, menu or announcement on open staff pages without a full reload: asks for the
// published stamp every 30 seconds (and when the tab comes back) and re-renders in place when it changed. Never
// while someone is typing or a form is busy, and not on the Design Studio (its preview already shows the change).
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { siteStampAction } from '../site-config-actions';

export function LiveConfig({ stamp, everyMs = 30_000 }: { stamp: string; everyMs?: number }) {
  const router = useRouter();
  const path = usePathname() || '/';
  const seen = useRef(stamp);
  useEffect(() => { seen.current = stamp; }, [stamp]);
  useEffect(() => {
    if (path === '/login' || path.startsWith('/enroll') || path.startsWith('/design')) return;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return;
      busy = true;
      try {
        const s = await siteStampAction();
        if (typeof s === 'string' && s !== seen.current) { seen.current = s; router.refresh(); }
      } catch { /* offline or signed out: try again later */ } finally { busy = false; }
    };
    const id = setInterval(() => void check(), everyMs);
    const onVis = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [router, path, everyMs]);
  return null;
}

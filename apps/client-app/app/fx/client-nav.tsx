'use client';
// Moves between pages without a full reload. Every plain link to one of our own pages is handed to the Next.js
// router, so the shared layout (menu, top bar, star sky, the 3D planet) stays mounted and only the page changes.
// Links are prefetched when the pointer rests on them or they get focus. Anything that is not a plain page link is
// left to the browser: other sites, new tabs, downloads, API routes, files, modified clicks, and links marked
// data-reload. The server still checks the session and ownership on every page, as before.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { routeFor } from '../../lib/nav-route';

/** The path to hand to the router, or null when the browser should handle the link itself. */
export function routable(a: HTMLAnchorElement, here: Location): string | null {
  return routeFor({ href: a.getAttribute('href'), target: a.target, download: a.hasAttribute('download'), reload: a.dataset.reload !== undefined }, here);
}

export function ClientNav() {
  const router = useRouter();
  useEffect(() => {
    const done = new Set<string>();
    const find = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null);
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = find(e);
      if (!a) return;
      const to = routable(a, window.location);
      if (!to) return;
      e.preventDefault();
      router.push(to);
    };
    const warm = (e: Event) => {
      const a = find(e);
      if (!a) return;
      const to = routable(a, window.location);
      if (!to || done.has(to)) return;
      done.add(to);
      router.prefetch(to);
    };
    // When the browser is idle, warm up every menu page once (a few at a time), so even the first click on a page
    // is quick. Only links in our own menus; the same rule as clicks decides what may be prefetched.
    let idle: number | null = null;
    const menu = () => [...document.querySelectorAll<HTMLAnchorElement>('.h-sidebar a[href], .h-topbar__quick a[href]')];
    const warmMenu = () => {
      const next = menu().map((a) => routable(a, window.location)).filter((to): to is string => !!to && !done.has(to)).slice(0, 3);
      for (const to of next) { done.add(to); router.prefetch(to); }
      if (next.length) schedule();
    };
    const schedule = () => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
      idle = w.requestIdleCallback ? w.requestIdleCallback(warmMenu, { timeout: 4_000 }) : window.setTimeout(warmMenu, 1_500);
    };
    schedule();
    document.addEventListener('click', onClick);
    document.addEventListener('pointerover', warm, { passive: true });
    document.addEventListener('focusin', warm);
    return () => {
      if (idle !== null) { const w = window as Window & { cancelIdleCallback?: (id: number) => void }; if (w.cancelIdleCallback) w.cancelIdleCallback(idle); else window.clearTimeout(idle); }
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerover', warm);
      document.removeEventListener('focusin', warm);
    };
  }, [router]);
  return null;
}

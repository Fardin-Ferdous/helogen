'use client';
// Opens staff portal pages without a full page reload (owner, 2026-12-13): a plain click on a link inside the frame
// goes through the Next.js router, so the menu and background stay and only the page changes. Pages are fetched
// ahead when a menu link is pointed at. No look change. See lib/soft-nav.ts for which clicks qualify.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { softNavTarget } from '@/lib/soft-nav';

export function SoftNav() {
  const router = useRouter();
  useEffect(() => {
    const linkOf = (e: Event) => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      return a instanceof HTMLAnchorElement && a.closest('.h-app') ? a : null;
    };
    const onClick = (e: MouseEvent) => {
      const a = linkOf(e);
      if (!a) return;
      const to = softNavTarget({
        button: e.button, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, defaultPrevented: e.defaultPrevented,
        href: a.getAttribute('href'), target: a.getAttribute('target'), download: a.hasAttribute('download'), reload: a.hasAttribute('data-reload'),
      }, window.location.origin, window.location.href);
      if (!to) return;
      e.preventDefault();
      router.push(to);
    };
    const onHover = (e: Event) => {
      const a = linkOf(e);
      if (!a || !a.closest('.h-app__nav')) return;
      const to = softNavTarget({ button: 0, meta: false, ctrl: false, shift: false, alt: false, defaultPrevented: false,
        href: a.getAttribute('href'), target: a.getAttribute('target'), download: a.hasAttribute('download'), reload: a.hasAttribute('data-reload') },
      window.location.origin, window.location.href);
      if (to) router.prefetch(to);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('pointerover', onHover, { passive: true });
    document.addEventListener('focusin', onHover);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerover', onHover);
      document.removeEventListener('focusin', onHover);
    };
  }, [router]);
  return null;
}

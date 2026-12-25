'use client';
import { useEffect } from 'react';

/**
 * Site-wide motion helpers for the Helogen Trader exchange look. One listener of each kind, delegated, rAF-throttled.
 * - html[data-scrolled] when the page is scrolled (top bar turns to glass).
 * - --mx/--my on the card under the pointer (light follows the pointer along the card edge).
 * - [data-magnetic]: the element leans a few pixels towards the pointer.
 * - [data-reveal]: gets data-shown="true" once it scrolls into view. That can land before React hydrates a page that is
 *   still streaming in, so every [data-reveal] element also carries suppressHydrationWarning (the attribute is ours).
 * Touch devices and reduced motion skip the pointer effects; nothing here blocks clicks or scrolling.
 */
const CARD_SEL = '.h-card, .kpi, .steps__item, .choice, .tr-glow-track';

export function TraderFx() {
  useEffect(() => {
    const root = document.documentElement;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

    let scrollQueued = false;
    const onScroll = () => {
      if (scrollQueued) return;
      scrollQueued = true;
      requestAnimationFrame(() => {
        scrollQueued = false;
        root.dataset.scrolled = window.scrollY > 8 ? 'true' : 'false';
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    let last: PointerEvent | null = null;
    let pointerQueued = false;
    let magnet: HTMLElement | null = null;
    const releaseMagnet = () => {
      if (magnet) magnet.style.transform = '';
      magnet = null;
    };
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !finePointer.matches) return;
      last = e;
      if (pointerQueued) return;
      pointerQueued = true;
      requestAnimationFrame(() => {
        pointerQueued = false;
        const ev = last;
        if (!ev || !(ev.target instanceof Element)) return;
        root.style.setProperty('--sx', `${ev.clientX}px`);
        root.style.setProperty('--sy', `${ev.clientY}px`);
        const card = ev.target.closest<HTMLElement>(CARD_SEL);
        if (card) {
          const r = card.getBoundingClientRect();
          card.style.setProperty('--mx', `${ev.clientX - r.left}px`);
          card.style.setProperty('--my', `${ev.clientY - r.top}px`);
        }
        if (reduce.matches || document.documentElement.dataset.hover === 'off') return releaseMagnet();
        const m = ev.target.closest<HTMLElement>('[data-magnetic]');
        if (m !== magnet) releaseMagnet();
        if (m) {
          magnet = m;
          const r = m.getBoundingClientRect();
          const strength = Number(m.dataset.magnetic) || 0.25;
          const dx = (ev.clientX - (r.left + r.width / 2)) * strength;
          const dy = (ev.clientY - (r.top + r.height / 2)) * strength;
          m.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        }
      });
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('pointerleave', releaseMagnet);

    // Scroll reveals. Without IntersectionObserver (or with reduced motion) everything is shown at once.
    const show = (el: Element) => el.setAttribute('data-shown', 'true');
    let io: IntersectionObserver | null = null;
    const watch = () => {
      const items = document.querySelectorAll('[data-reveal]:not([data-shown])');
      if (reduce.matches || !('IntersectionObserver' in window)) return items.forEach(show);
      io ??= new IntersectionObserver(
        (entries) => entries.forEach((en) => { if (en.isIntersecting) { show(en.target); io?.unobserve(en.target); } }),
        { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
      );
      items.forEach((el) => io!.observe(el));
    };
    watch();
    // Pages swap content without a reload: look for new reveal items when the DOM changes (cheap: attribute query).
    const mo = new MutationObserver(() => watch());
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('pointerleave', releaseMagnet);
      io?.disconnect();
      mo.disconnect();
    };
  }, []);
  return null;
}

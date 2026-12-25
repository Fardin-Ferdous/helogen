'use client';
import { useEffect } from 'react';

/**
 * Butter-smooth mouse-wheel scrolling for the home page (flag home.smooth_scroll). A notched wheel jumps ~100px per
 * click; here each click moves a target instead and the page glides to it (eased, one rAF loop that stops when it
 * arrives). It still scrolls the real page (window.scrollTo), so the CSS scroll-driven story, anchors, the scroll bar,
 * find-in-page and screen readers all behave as normal. Only for a fine pointer with a wheel: touch, keyboard,
 * trackpad pinch (ctrl), sideways scrolling, inner scrolling boxes, an open menu and reduced motion are left alone.
 * Nothing is rendered.
 */
export function SmoothWheel() {
  useEffect(() => {
    if ((window.matchMedia('(prefers-reduced-motion: reduce)').matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? ''))) return;
    if (!window.matchMedia('(pointer: fine)').matches) return;
    const root = document.documentElement;
    let target = window.scrollY, raf = 0, ours = false, last = 0;
    const max = () => root.scrollHeight - window.innerHeight;

    // Exponential ease towards the target, by time (not per frame), so it feels the same at 60, 120 or 144 Hz.
    const step = (t: number) => {
      const dt = last ? Math.min(t - last, 50) : 16; last = t;
      const y = window.scrollY, d = target - y;
      if (Math.abs(d) < 0.5) { ours = true; window.scrollTo(0, target); raf = 0; last = 0; return; }
      ours = true;
      window.scrollTo(0, y + d * (1 - Math.exp(-dt / 170)));
      raf = requestAnimationFrame(step);
    };
    const scrollsInside = (el: EventTarget | null, dy: number) => {
      for (let n = el instanceof Element ? el : null; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) {
          if ((dy > 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1) || (dy < 0 && n.scrollTop > 0)) return true;
        }
      }
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (document.body.style.overflow === 'hidden' || scrollsInside(e.target, e.deltaY)) return;
      const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
      e.preventDefault();
      if (!raf) target = window.scrollY;           // start from where the page really is
      target = Math.max(0, Math.min(max(), target + px));
      if (!raf) raf = requestAnimationFrame(step);
    };
    // Any other scroll (keys, scroll bar, anchor link, find) takes over: forget our target.
    const onScroll = () => { if (ours) { ours = false; return; } if (raf) { cancelAnimationFrame(raf); raf = 0; last = 0; } target = window.scrollY; };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('wheel', onWheel); window.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, []);
  return null;
}

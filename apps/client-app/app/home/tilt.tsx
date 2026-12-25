'use client';
import { useEffect } from 'react';

/**
 * Hover tilt with a gold glow for the home hero cards (`.st-cut`). The card leans towards the pointer (up to ~8°)
 * and a soft light follows it; on leave it eases back. One listener per card, the work is a few CSS variables in a
 * rAF (the `rotate` property is composited, so no layout). Only for a fine pointer with motion allowed: touch and
 * reduced motion get the plain card. Nothing is rendered.
 */
export function TiltCards({ selector = '.st-cut' }: { selector?: string }) {
  useEffect(() => {
    if ((window.matchMedia('(prefers-reduced-motion: reduce)').matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? ''))) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const cards = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const offs = cards.map((el) => {
      let raf = 0, px = 0, py = 0;
      const apply = () => {
        raf = 0;
        const r = el.getBoundingClientRect();
        const x = (px - r.left) / r.width - 0.5, y = (py - r.top) / r.height - 0.5;   // -0.5 … 0.5
        const len = Math.hypot(x, y) || 1;
        el.style.setProperty('--tx', String(-y / len));
        el.style.setProperty('--ty', String(x / len));
        el.style.setProperty('--ta', `${Math.min(1, Math.hypot(x, y) * 2) * 8}deg`);
        el.style.setProperty('--gx', `${(x + 0.5) * 100}%`);
        el.style.setProperty('--gy', `${(y + 0.5) * 100}%`);
      };
      const move = (e: PointerEvent) => { px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(apply); };
      const enter = (e: PointerEvent) => { el.dataset.hover = 'true'; move(e); };
      const leave = () => { if (raf) cancelAnimationFrame(raf); raf = 0; delete el.dataset.hover; el.style.setProperty('--ta', '0deg'); };
      el.addEventListener('pointerenter', enter);
      el.addEventListener('pointermove', move, { passive: true });
      el.addEventListener('pointerleave', leave);
      return () => { leave(); el.removeEventListener('pointerenter', enter); el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); };
    });
    return () => { for (const off of offs) off(); };
  }, [selector]);
  return null;
}

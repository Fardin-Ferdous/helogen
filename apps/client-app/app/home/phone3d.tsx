'use client';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A 3D phone that a person can turn by hand (mouse, pen or touch, sideways drag) to see the back with its camera.
 * Pure CSS 3D: the front (the app screen), the back (camera module and crest) and stacked rounded slices that give the
 * body its thickness and round edges. On release it keeps a little spin, then settles softly on the nearest face
 * (front or back, with a slight angle so it still looks 3D). Arrow keys turn it too when it has focus.
 * Its drags are its own: events stop at the phone, and it ignores a press while the Earth is being dragged.
 * Only `transform` changes (one element, in a rAF), so it stays smooth. Reduced motion: no spin, it snaps.
 */
const REST = -16;          // resting angle so the phone shows its side a little
const SLICES = 9;          // layers that make the body thickness

export function Phone3D({ label, front, back }: { label: string; front: ReactNode; back: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current, b = body.current;
    if (!el || !b) return;
    const reduce = (window.matchMedia('(prefers-reduced-motion: reduce)').matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? ''));
    let ry = REST, rx = 6, v = 0, target = REST, dragging = false, raf = 0, last = 0;
    let sx = 0, sy = 0, lastX = 0, lastT = 0, axis: 'x' | 'y' | null = null, id = -1;
    const apply = () => { b.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`; };
    const nearest = (a: number) => Math.round((a - REST) / 180) * 180 + REST;
    const tick = (t: number) => {
      raf = 0;
      const dt = Math.min(last ? t - last : 16, 50); last = t;
      if (!dragging) {
        if (Math.abs(v) > 0.005) { ry += v * dt; v *= Math.exp(-dt / 420); target = nearest(ry + v * 300); }
        else v = 0;
        const k = 1 - Math.exp(-dt / 380);
        if (Math.abs(v) < 0.05) ry += (target - ry) * k;
        rx += (6 - rx) * k;
      }
      apply();
      if (dragging || Math.abs(v) > 0.005 || Math.abs(target - ry) > 0.05 || Math.abs(6 - rx) > 0.05) raf = requestAnimationFrame(tick);
      else last = 0;
    };
    const run = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || document.documentElement.dataset.globeDrag) return;   // the Earth is being turned: leave it
      e.stopPropagation();   // a drag that starts on the phone never reaches the Earth
      id = e.pointerId; sx = lastX = e.clientX; sy = e.clientY; lastT = e.timeStamp; axis = e.pointerType === 'touch' ? null : 'x';
      dragging = axis === 'x'; v = 0;
      if (dragging) { el.setPointerCapture(id); el.dataset.drag = 'true'; run(); }
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      if (axis === null) {   // touch: decide the direction first, so up/down still scrolls the page
        const dx = Math.abs(e.clientX - sx), dy = Math.abs(e.clientY - sy);
        if (dx < 8 && dy < 8) return;
        if (dy > dx) { id = -1; return; }
        axis = 'x'; dragging = true; el.setPointerCapture(id); el.dataset.drag = 'true'; lastX = e.clientX; lastT = e.timeStamp; run();
      }
      if (!dragging) return;
      e.stopPropagation();   // while the phone turns, the Earth does not lean or spin
      const dx = e.clientX - lastX, dtm = Math.max(1, e.timeStamp - lastT);
      ry += dx * 0.55; rx = 6 - Math.max(-10, Math.min(10, (e.clientY - sy) * 0.06));
      v = reduce ? 0 : 0.7 * v + 0.3 * ((dx * 0.55) / dtm);
      lastX = e.clientX; lastT = e.timeStamp;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      if (!dragging) return;
      e.stopPropagation();
      dragging = false; delete el.dataset.drag;
      if (e.timeStamp - lastT > 80) v = 0;   // held still before letting go: no throw
      target = nearest(ry + (reduce ? 0 : v * 300));
      if (reduce) { ry = target; rx = 6; }
      run();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      target = nearest(ry) + (e.key === 'ArrowRight' ? 180 : -180); v = 0;
      if (reduce) ry = target;
      run();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', key);
    apply();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('keydown', key);
    };
  }, []);
  return (
    <figure ref={box} className="st-phone3d" aria-label={label} tabIndex={0}>
      <div ref={body} className="st-phone3d__body">
        {Array.from({ length: SLICES }, (_, i) => <span key={i} className="st-phone3d__slice" aria-hidden="true" style={{ transform: `translateZ(${((i - (SLICES - 1) / 2) * 1.5).toFixed(2)}px)` }} />)}
        <div className="st-phone st-phone3d__front">{front}</div>
        <div className="st-phone3d__back" aria-hidden="true">{back}</div>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}

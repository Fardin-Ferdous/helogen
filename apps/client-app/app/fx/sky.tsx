'use client';
import { useEffect, useRef } from 'react';

/**
 * The night sky behind the sign-in and home pages: twinkling stars, slow gold dust, an occasional shooting star,
 * and a soft light under the pointer. One 2D canvas, capped pixel ratio, fewer particles on small screens,
 * paused when the tab is hidden, nothing at all with reduced motion. Purely decorative (aria-hidden).
 * `still` (signed-in dashboard, owner 2026-12-13): one calm picture instead: warm yellow-white stars and a few soft gold
 * glows, drawn once (again on resize), no twinkle, dust, shooting stars or pointer light. Shown with reduced motion too.
 */
interface Star { x: number; y: number; r: number; a: number; tw: number; ph: number }
interface Dust { x: number; y: number; r: number; vx: number; vy: number; a: number }
interface Meteor { x0: number; y0: number; vx: number; vy: number; born: number; max: number }

export function Sky({ density = 1, still = false }: { density?: number; still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!still && (window.matchMedia('(prefers-reduced-motion: reduce)').matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? ''))) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    if (still) return drawStill(canvas, ctx, density);
    const light = () => document.documentElement.dataset.theme === 'light';
    const makeSprite = (rgb: string) => {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const x = c.getContext('2d');
      if (x) { const g = x.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = g; x.fillRect(0, 0, 32, 32); }
      return c;
    };
    const sprite = makeSprite('240, 185, 11'), spriteLight = makeSprite('138, 97, 0');

    let w = 0, h = 0, dpr = 1;
    let stars: Star[] = [];
    let dust: Dust[] = [];
    const meteors: Meteor[] = [];
    let raf = 0;
    let running = true;
    let nextMeteor = performance.now() + 1500;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const area = (w * h) / 10000;
      const small = w < 720;
      const nStars = Math.min(Math.round(area * (small ? 0.9 : 1.4) * density), 260);
      const nDust = Math.min(Math.round(area * (small ? 0.12 : 0.22) * density), 48);
      stars = Array.from({ length: nStars }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.1 + 0.2, a: Math.random() * 0.6 + 0.2, tw: Math.random() * 0.002 + 0.0006, ph: Math.random() * Math.PI * 2 }));
      dust = Array.from({ length: nDust }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 2.2 + 0.8, vx: (Math.random() - 0.5) * 0.08, vy: -Math.random() * 0.12 - 0.02, a: Math.random() * 0.35 + 0.1 }));
    };

    const frame = (t: number) => {
      if (!running) return;
      // Light-effects mode (slow device): stop drawing; CSS hides the canvas.
      if (document.documentElement.dataset.fx === 'lite') { running = false; return; }
      ctx.clearRect(0, 0, w, h);
      const lt = light();
      // Stars
      for (const s of stars) {
        const a = s.a * (0.55 + 0.45 * Math.sin(t * s.tw + s.ph));
        ctx.fillStyle = lt ? `rgba(30, 35, 41,${(a * 0.5).toFixed(3)})` : `rgba(255, 255, 255,${a.toFixed(3)})`;
        ctx.fillRect(s.x, s.y, s.r, s.r);
      }
      // Gold dust drifting upwards
      for (const d of dust) {
        d.x += d.vx; d.y += d.vy;
        if (d.y < -10) { d.y = h + 10; d.x = Math.random() * w; }
        if (d.x < -10) d.x = w + 10; else if (d.x > w + 10) d.x = -10;
        // One pre-drawn glow sprite, scaled and faded per particle (no new gradient every frame).
        ctx.globalAlpha = lt ? d.a * 0.5 : d.a;
        ctx.drawImage(lt ? spriteLight : sprite, d.x - d.r * 4, d.y - d.r * 4, d.r * 8, d.r * 8);
        ctx.globalAlpha = 1;
      }
      // Shooting stars: one every 2.5–5.5 s (was 4–9 s), dark theme only. Same fall speed and length as before
      // (~1.2–1.7 s), but moved on the clock (not per frame) so it glides evenly at any frame rate, with a soft
      // fade in while the tail grows and a soft fade out.
      if (!lt && t > nextMeteor && meteors.length < 2) {
        const fromLeft = Math.random() < 0.5;
        const speed = 0.54 + Math.random() * 0.3;    // px per ms (= the old 9–14 px per frame at 60 fps)
        meteors.push({ x0: fromLeft ? Math.random() * w * 0.5 : w * 0.5 + Math.random() * w * 0.5, y0: Math.random() * h * 0.35, vx: fromLeft ? speed : -speed, vy: speed * 0.42, born: t, max: 1170 + Math.random() * 500 });
        nextMeteor = t + 2500 + Math.random() * 3000;
      }
      for (let i = meteors.length - 1; i >= 0; i--) {
        const m = meteors[i]!;
        const p = Math.min(1, Math.max(0, (t - m.born) / m.max));
        const run = p * m.max;                                         // travel time (ms)
        const x = m.x0 + m.vx * run, y = m.y0 + m.vy * run;
        const k = Math.sin(Math.PI * Math.pow(p, 0.8));                // smooth fade in and out
        const sp = Math.hypot(m.vx, m.vy);
        const len = sp * 200 * Math.min(1, p * 4);                     // tail grows in
        const tx = x - (m.vx / sp) * len, ty = y - (m.vy / sp) * len;
        if (k > 0.004 && len > 1) {
          const tail = ctx.createLinearGradient(x, y, tx, ty);
          tail.addColorStop(0, `rgba(245,243,255,${(0.9 * k).toFixed(3)})`);
          tail.addColorStop(0.3, `rgba(248, 209, 47,${(0.45 * k).toFixed(3)})`);
          tail.addColorStop(1, 'rgba(240, 185, 11,0)');
          ctx.strokeStyle = tail; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
        }
        if (p >= 1 || x < -200 || x > w + 200 || y > h + 200) meteors.splice(i, 1);
      }
      raf = requestAnimationFrame(frame);
    };

    const onVis = () => {
      if (document.hidden) { running = false; cancelAnimationFrame(raf); }
      else if (!running) { running = true; raf = requestAnimationFrame(frame); }
    };
    let resizeTimer = 0;
    const onResize = () => { window.clearTimeout(resizeTimer); resizeTimer = window.setTimeout(resize, 150); };

    resize();
    raf = requestAnimationFrame(frame);
    canvas.dataset.ready = 'true';
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [density, still]);
  return (
    <>
      <canvas ref={ref} className="tr-sky" data-still={still ? 'true' : undefined} aria-hidden="true" />
      {still ? null : <div className="tr-spot" aria-hidden="true" />}
    </>
  );
}

/** A fixed random (same picture every time, so it never jumps on resize or page change). */
function seeded(seed: number) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
}

/** The still sky: drawn once, redrawn only when the window size changes. Returns the clean-up. */
function drawStill(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, density: number): () => void {
  const draw = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const light = document.documentElement.dataset.theme === 'light';
    const rnd = seeded(20261213);
    const area = (w * h) / 10000;
    const n = Math.min(Math.round(area * (w < 720 ? 2.2 : 3.4) * density), 640);
    for (let i = 0; i < n; i++) {
      // Many small stars, fewer big ones (a cubed random keeps most of them tiny).
      const x = rnd() * w, y = rnd() * h, r = Math.pow(rnd(), 3) * 1.6 + 0.35, a = rnd() * 0.5 + 0.4, warm = rnd();
      // Mostly pale gold, some warm white, a few deeper amber.
      const rgb = light ? '120, 86, 0' : warm < 0.55 ? '255, 224, 140' : warm < 0.85 ? '255, 244, 214' : '240, 185, 11';
      ctx.fillStyle = `rgba(${rgb},${(light ? a * 0.45 : a).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      if (!light && r > 1.1) {
        // The brightest stars get a soft halo.
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 6);
        g.addColorStop(0, `rgba(255, 214, 102,${(a * 0.5).toFixed(3)})`); g.addColorStop(1, 'rgba(255, 214, 102,0)');
        ctx.fillStyle = g; ctx.fillRect(x - r * 6, y - r * 6, r * 12, r * 12);
      }
    }
    // A few large, very soft gold glows (still, like distant nebula light).
    for (let i = 0; i < 5; i++) {
      const x = rnd() * w, y = rnd() * h * 0.8, R = (rnd() * 0.18 + 0.12) * Math.max(w, h);
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, light ? 'rgba(240, 185, 11,0.05)' : 'rgba(240, 185, 11,0.07)'); g.addColorStop(1, 'rgba(240, 185, 11,0)');
      ctx.fillStyle = g; ctx.fillRect(x - R, y - R, R * 2, R * 2);
    }
    canvas.dataset.ready = 'true';
  };
  let timer = 0;
  const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(draw, 150); };
  draw();
  window.addEventListener('resize', onResize);
  return () => { window.clearTimeout(timer); window.removeEventListener('resize', onResize); };
}

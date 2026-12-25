'use client';
import { useEffect, useRef } from 'react';

/**
 * The home page planet: a slowly turning globe made of glowing dots, drawn with plain WebGL (no 3D library, so no new
 * dependency). Land is made up by a noise function, not a real map. One draw call; pixel ratio capped at 1.5; fewer
 * dots on small screens; paused when off-screen or when the tab is hidden; a single still frame with reduced motion or
 * on a weak device (software rendering or under ~24 fps also switches the whole site to light effects:
 * html[data-fx=lite]); without WebGL the CSS planet behind it is all that shows. Purely decorative (aria-hidden).
 */

const VERT = `
attribute vec3 aPos;
attribute float aLand;
uniform float uRot;
uniform float uTilt;
uniform float uScale;
uniform float uSize;
varying float vAlpha;
varying float vLight;
varying float vRim;
void main() {
  float c = cos(uRot), s = sin(uRot);
  vec3 p = vec3(c * aPos.x + s * aPos.z, aPos.y, -s * aPos.x + c * aPos.z);
  float ct = cos(uTilt), st = sin(uTilt);
  p = vec3(p.x, ct * p.y - st * p.z, st * p.y + ct * p.z);
  float front = smoothstep(-0.02, 0.3, p.z);
  vAlpha = front * mix(0.16, 1.0, aLand);
  vLight = clamp(dot(p, normalize(vec3(-0.35, 0.75, 0.55))) * 0.5 + 0.5, 0.0, 1.0);
  vRim = 1.0 - clamp(p.z, 0.0, 1.0);
  gl_Position = vec4(p.x * uScale, p.y * uScale, 0.0, 1.0);
  gl_PointSize = uSize * mix(0.55, 1.0, aLand) * (0.55 + 0.45 * clamp(p.z, 0.0, 1.0));
}`;

const FRAG = `
precision mediump float;
varying float vAlpha;
varying float vLight;
varying float vRim;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;
  float soft = smoothstep(0.5, 0.15, r);
  vec3 deep = vec3(0.941, 0.725, 0.043);
  vec3 pale = vec3(0.973, 0.820, 0.184);
  vec3 ink = vec3(1.0, 0.98, 0.92);
  vec3 col = mix(deep, pale, vLight);
  col = mix(col, ink, pow(vLight, 6.0) * 0.6);
  float a = vAlpha * soft * (0.5 + 0.6 * vLight) * (0.85 + 0.5 * vRim);
  gl_FragColor = vec4(col * a, a);
}`;

/* Small, fast 3D value noise for the made-up continents. */
function hash(x: number, y: number, z: number) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
function noise(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}
function land(x: number, y: number, z: number) {
  let f = 0, amp = 0.5, freq = 1.6;
  for (let o = 0; o < 4; o++) { f += amp * noise(x * freq + 11, y * freq + 7, z * freq + 3); amp *= 0.5; freq *= 2.1; }
  return f > 0.47 ? 1 : 0;
}

/** Dots in neat latitude rows (like a printed map), fewer per row towards the poles. */
function buildDots(rows: number) {
  const out: number[] = [];
  for (let i = 0; i < rows; i++) {
    const lat = -Math.PI / 2 + ((i + 0.5) / rows) * Math.PI;
    const ring = Math.cos(lat);
    const n = Math.max(1, Math.round(rows * 2 * ring));
    for (let j = 0; j < n; j++) {
      const lon = (j / n) * Math.PI * 2 + (i % 2) * (Math.PI / n);
      const x = ring * Math.cos(lon), y = Math.sin(lat), z = ring * Math.sin(lon);
      out.push(x, y, z, land(x, y, z));
    }
  }
  return new Float32Array(out);
}

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
  return sh;
}

/** `rows`: dot rows (detail); `dot`: dots across the globe's width (bigger = smaller dots); `maxDpr`: pixel-ratio cap (1 for a very large globe); `speed`: turning speed (1 = one turn in ~2 min); `drag`: the planet can be grabbed and spun by hand (see below). Defaults suit the home hero. */
export function Globe({ className, rows, dot, maxDpr = 1.5, speed = 1, drag = false, fixed = false }: { className?: string; rows?: number; dot?: number; maxDpr?: number; speed?: number; drag?: boolean; fixed?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const slowDevice = (navigator.hardwareConcurrency ?? 8) <= 2
      || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 2;
    // fixed: one still frame always (signed-in dashboard, owner 2026-12-13: a static background).
    const still = fixed || (window.matchMedia('(prefers-reduced-motion: reduce)').matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? '')) || slowDevice;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl || gl.isContextLost()) { canvas.dataset.off = 'true'; return; }
    delete canvas.dataset.off;
    // Software rendering (no graphics chip) cannot keep up: show one still frame instead.
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    const soft = /swiftshader|llvmpipe|software|basic render/i.test(renderer);

    const vs = compile(gl, gl.VERTEX_SHADER, VERT), fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) { canvas.dataset.off = 'true'; return; }
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.dataset.off = 'true'; return; }
    gl.useProgram(prog);

    const small = window.innerWidth < 720;
    const data = buildDots(rows ?? (small ? 80 : 128));
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos'), aLand = gl.getAttribLocation(prog, 'aLand');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aLand); gl.vertexAttribPointer(aLand, 1, gl.FLOAT, false, 16, 12);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRot = u('uRot'), uTilt = u('uTilt'), uScale = u('uScale'), uSize = u('uSize');
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(uScale, 0.92);
    const count = data.length / 4;

    let dpr = 1;
    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
      // Dot size follows the globe's size on screen, so the pattern looks the same on every screen.
      gl.uniform1f(uSize, Math.max(1.2, (canvas.clientWidth * dpr) / (dot ?? (small ? 200 : 250))));
    };

    const tilt = 0.42;
    let rot = 0.6, tRot = 0, tTilt = 0, offRot = 0, offTilt = 0, tiltDrag = 0;
    const draw = () => {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uRot, rot + offRot);
      gl.uniform1f(uTilt, tilt + offTilt + tiltDrag);
      gl.drawArrays(gl.POINTS, 0, count);
    };

    size();
    draw();
    canvas.dataset.ready = 'true';
    const ro = new ResizeObserver(() => { size(); draw(); });
    ro.observe(canvas);
    if (soft || slowDevice) document.documentElement.dataset.fx = 'lite';
    if (still || soft) { canvas.dataset.still = 'true'; return () => { ro.disconnect(); gl.deleteBuffer(buf); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); }; }

    // Pointer: the planet leans a little towards the pointer (mouse and pen only, eased).
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      tRot = (e.clientX / window.innerWidth - 0.5) * 0.35;
      tTilt = (e.clientY / window.innerHeight - 0.5) * 0.1;
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    // Drag to spin (flag `drag`). The canvas sits behind the page (pointer-events: none), so the window listens and a
    // press counts only when it lands on the planet's disc and not on text, a link, a button or a card. Sideways drag
    // spins it, up/down tilts it a little; on release it keeps the speed of the throw and slows down smoothly, then the
    // normal slow turn carries on. Touch: sideways drags spin (the hero allows only vertical panning, so up/down
    // still scrolls the page). The mouse cursor shows a grab hand over the disc.
    let spin = 0, dragging = false, px = 0, py = 0, pt = 0;
    const SKIP = 'a, button, input, select, textarea, label, summary, [role="button"], h1, h2, h3, p, li, .st-cut, .st-feat, .st-phone3d, .hm-nav, .hm-menu';
    const onDisc = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, rad = (r.width / 2) * 0.92;
      return (x - cx) ** 2 + (y - cy) ** 2 < rad * rad && y > 0 && y < window.innerHeight;
    };
    const grabbable = (e: PointerEvent) => !(e.target instanceof Element && e.target.closest(SKIP)) && onDisc(e.clientX, e.clientY);
    const root = document.documentElement;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !grabbable(e)) return;
      dragging = true; px = e.clientX; py = e.clientY; pt = e.timeStamp; spin = 0;
      root.dataset.globeDrag = 'true';
      if (e.pointerType !== 'touch') e.preventDefault();   // no text selection while dragging
      schedule();
    };
    const onDragMove = (e: PointerEvent) => {
      if (!dragging) {
        if (e.pointerType !== 'touch' && !hoverRaf) { const x = e.clientX, y = e.clientY, el = e.target; hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; const on = !(el instanceof Element && el.closest(SKIP)) && onDisc(x, y); if (on) root.dataset.globeHover = 'true'; else delete root.dataset.globeHover; }); }
        return;
      }
      const w = canvas.getBoundingClientRect().width || 1;
      const dx = e.clientX - px, dy = e.clientY - py, dt = Math.max(1, e.timeStamp - pt);
      const a = (dx / w) * Math.PI * 1.6;            // a drag across the whole disc turns it ~290°
      rot += a;
      tiltDrag = Math.max(-0.25, Math.min(0.25, tiltDrag + (dy / w) * 1.2));
      spin = spin * 0.6 + (a / dt) * 0.4;            // rad per ms, smoothed
      px = e.clientX; py = e.clientY; pt = e.timeStamp;
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false; delete root.dataset.globeDrag;
      spin = Math.max(-0.012, Math.min(0.012, spin));
    };
    let hoverRaf = 0;
    if (drag) {
      window.addEventListener('pointerdown', onDown);
      window.addEventListener('pointermove', onDragMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }

    let raf = 0, last = 0, visible = true;
    // Slow-device check. It waits until the page has loaded and settled (3 s after mount), because the first frames
    // are always slow while the page builds; a busy start must not switch the whole site to the still look. Then it
    // watches 120 frames and only gives up when the MEDIAN frame is slower than about 24 fps (a few hitches don't count).
    const probeFrom = performance.now() + 3000;
    const probeFrames: number[] = []; let slow = false;
    const loop = (t: number) => {
      raf = 0;
      const real = last ? t - last : 16;
      const dt = Math.min(real, 50);
      last = t;
      if (probeFrames.length < 120 && t > probeFrom && document.readyState === 'complete' && !document.hidden) {
        probeFrames.push(real);
        if (probeFrames.length === 120 && (probeFrames.slice().sort((a, b) => a - b)[60] ?? 0) > 42) { slow = true; canvas.dataset.still = 'true'; document.documentElement.dataset.fx = 'lite'; return; }
      }
      if (!dragging) {
        rot += dt * 0.000045 * speed + spin * dt;     // auto turn plus what is left of a throw
        spin *= Math.exp(-dt / 900);                   // the throw slows down smoothly (~1 s)
        tiltDrag *= Math.exp(-dt / 1200);              // and the tilt drifts back
      }
      const k = 1 - Math.exp(-dt / 400);   // pointer lean eases by time, the same at any refresh rate
      offRot += (tRot - offRot) * k;
      offTilt += (tTilt - offTilt) * k;
      draw();
      schedule();
    };
    const schedule = () => { if (!raf && !slow && visible && !document.hidden) raf = requestAnimationFrame(loop); };
    const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; if (probeFrames.length < 120) probeFrames.length = 0; };
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) schedule(); else stop(); });
    io.observe(canvas);
    const onVis = () => { if (document.hidden) stop(); else schedule(); };
    document.addEventListener('visibilitychange', onVis);
    const onLost = (e: Event) => { e.preventDefault(); stop(); visible = false; canvas.dataset.off = 'true'; };
    canvas.addEventListener('webglcontextlost', onLost);
    schedule();

    return () => {
      stop();
      io.disconnect(); ro.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      delete root.dataset.globeHover; delete root.dataset.globeDrag;
      document.removeEventListener('visibilitychange', onVis);
      canvas.removeEventListener('webglcontextlost', onLost);
      // Free the GPU objects. The context itself stays with the canvas (React may run this effect again on it).
      gl.deleteBuffer(buf); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs);
    };
  }, [rows, dot, maxDpr, speed, drag, fixed]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

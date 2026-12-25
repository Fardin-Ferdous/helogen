'use client';
// Small 3D coins drifting through the background (flag fx.coin_drift): thick metal coins with a coin logo on each face and
// a ridged gold edge, tumbling slowly as they float across the screen, a little faster when they are nearer. One
// full-screen WebGL canvas behind the page (z-index -1, pointer-events none), so they never cover text or catch
// clicks. Far coins are smaller, dimmer and softer. Scrolling moves near coins more than far ones (depth).
// Logos come from the bundled set in public/crypto (same origin, so the texture is allowed by the CSP and never
// taints the canvas). Few coins, pixel ratio capped, paused when the tab is hidden. With reduced motion or light
// effects it draws one still frame. Purely decorative (aria-hidden).
import { useEffect, useRef } from 'react';

const LOGOS = ['btc', 'eth', 'usdt', 'bnb', 'sol', 'xrp', 'usdc', 'trx'] as const;   // 4 × 2 texture atlas
const SEG = 56;            // edge segments
const THICK = 0.16;        // half thickness, coin radius is 1
const FOV = 0.7;           // vertical field of view (rad)
const WRAP = 1.45;         // screen units past the edge before a coin comes back on the other side

const VERT = `
attribute vec3 aPos;
attribute vec3 aNrm;
attribute vec3 aUV;        // faces: x, y on the face (-1..1), z = 0 front / 1 back; edge: angle, 0, 2
uniform mat3 uRot;
uniform vec3 uAt;
uniform float uSize;
uniform mat4 uProj;
varying vec3 vN;
varying vec3 vW;
varying vec3 vUV;
void main() {
  vec3 w = uRot * (aPos * uSize) + uAt;
  vN = uRot * aNrm;
  vW = w;
  vUV = aUV;
  gl_Position = uProj * vec4(w, 1.0);
}`;

const FRAG = `
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uCell;
uniform float uAlpha;
uniform float uSoft;
varying vec3 vN;
varying vec3 vW;
varying vec3 vUV;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(-vW);
  if (dot(n, v) < 0.0) n = -n;
  vec3 gold = vec3(0.96, 0.74, 0.26);
  vec3 base;
  float shine = 1.0;
  if (vUV.z > 1.5) {
    base = gold * (0.72 + 0.28 * step(0.0, sin(vUV.x * 110.0)));             // milled edge
  } else {
    vec2 p = vUV.xy;
    if (vUV.z > 0.5) p.x = -p.x;                                              // back face reads the right way round
    float r = length(p);
    if (r > 0.8) {
      float t = (r - 0.8) / 0.2;
      base = gold * (0.7 + 0.45 * (1.0 - abs(t * 2.0 - 1.0)));               // raised rim
    } else {
      vec2 uv = uCell + (vec2(p.x, -p.y) / 0.8 * 0.5 + 0.5) * vec2(0.25, 0.5);
      vec4 c = texture2D(uTex, uv, uSoft);
      base = mix(gold * 0.5, c.rgb, c.a);
      shine = 0.5;
    }
  }
  vec3 l = normalize(vec3(-0.4, 0.65, 0.65));
  float d = max(dot(n, l), 0.0);
  float s = pow(max(dot(n, normalize(l + v)), 0.0), 36.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 col = base * (0.38 + 0.8 * d) + vec3(1.0, 0.93, 0.75) * s * 0.7 * shine + gold * rim * 0.3;
  gl_FragColor = vec4(col * uAlpha, uAlpha);
}`;

/** One coin: a short cylinder, faces as fans and a band for the edge. Interleaved pos(3) normal(3) uv(3). */
function coinMesh(): Float32Array {
  const out: number[] = [];
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, k: number) => out.push(x, y, z, nx, ny, nz, u, v, k);
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    put(0, 0, THICK, 0, 0, 1, 0, 0, 0); put(c0, s0, THICK, 0, 0, 1, c0, s0, 0); put(c1, s1, THICK, 0, 0, 1, c1, s1, 0);
    put(0, 0, -THICK, 0, 0, -1, 0, 0, 1); put(c1, s1, -THICK, 0, 0, -1, c1, s1, 1); put(c0, s0, -THICK, 0, 0, -1, c0, s0, 1);
    put(c0, s0, THICK, c0, s0, 0, a0, 0, 2); put(c0, s0, -THICK, c0, s0, 0, a0, 0, 2); put(c1, s1, THICK, c1, s1, 0, a1, 0, 2);
    put(c1, s1, THICK, c1, s1, 0, a1, 0, 2); put(c0, s0, -THICK, c0, s0, 0, a0, 0, 2); put(c1, s1, -THICK, c1, s1, 0, a1, 0, 2);
  }
  return new Float32Array(out);
}

/** Rotation matrix (row-major) for an angle around a unit axis. */
function axisAngle(x: number, y: number, z: number, t: number): number[] {
  const c = Math.cos(t), s = Math.sin(t), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}
const cols = (m: number[]) => new Float32Array([m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!]);
const wrap = (v: number) => ((((v + WRAP) % (2 * WRAP)) + 2 * WRAP) % (2 * WRAP)) - WRAP;

interface Coin { x: number; y: number; z: number; vx: number; vy: number; ax: number; ay: number; az: number; ang: number; spin: number; tilt: number[]; cell: number }

function makeCoins(n: number): Coin[] {
  return Array.from({ length: n }, (_, i) => {
    const near = i / Math.max(1, n - 1);                     // spread evenly from far to near
    const z = -(25 - near * 12) + (Math.random() - 0.5) * 2;
    let ax = Math.random() - 0.5, ay = Math.random() - 0.5, az = (Math.random() - 0.5) * 0.4;
    const l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l;
    return {
      x: (i / n) * 2 * WRAP - WRAP + Math.random() * 0.4, y: (Math.random() * 2 - 1) * 1.1, z,
      vx: -(0.012 + Math.random() * 0.02) * (1 + near * 0.6), vy: (0.008 + Math.random() * 0.016) * (1 + near * 0.6),
      ax, ay, az, ang: Math.random() * Math.PI * 2, spin: (0.25 + Math.random() * 0.45) * (Math.random() < 0.5 ? -1 : 1),
      tilt: axisAngle(1, 0, 0, (Math.random() - 0.5) * 1.2), cell: i % LOGOS.length,
    };
  });
}

function loadAtlas(): Promise<HTMLCanvasElement> {
  const cell = 256, pad = 8;
  const atlas = document.createElement('canvas'); atlas.width = cell * 4; atlas.height = cell * 2;
  const ctx = atlas.getContext('2d');
  return Promise.all(LOGOS.map((code, i) => new Promise<void>((done) => {
    const img = new Image();
    img.onload = () => { ctx?.drawImage(img, (i % 4) * cell + pad, Math.floor(i / 4) * cell + pad, cell - pad * 2, cell - pad * 2); done(); };
    img.onerror = () => done();                               // a missing logo leaves a plain gold face
    img.src = `/crypto/${code}.svg`;
  }))).then(() => atlas);
}

export function CoinDrift() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl || gl.isContextLost()) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');   // one query object, read every frame
    const still = () => document.documentElement.dataset.fx === 'lite' || reduce.matches || ['off', 'reduced'].includes(document.documentElement.dataset.motion ?? '');

    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram()!; gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const mesh = coinMesh(), count = mesh.length / 9;
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    const attr = (name: string, size: number, off: number) => { const a = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 36, off * 4); };
    attr('aPos', 3, 0); attr('aNrm', 3, 3); attr('aUV', 3, 6);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRot = u('uRot'), uAt = u('uAt'), uSize = u('uSize'), uProj = u('uProj'), uCell = u('uCell'), uAlpha = u('uAlpha'), uSoft = u('uSoft');
    gl.uniform1i(u('uTex'), 0);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    let w = 1, h = 1, aspect = 1, small = 1, coins: Coin[] = [];
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = Math.max(1, Math.round(window.innerWidth * dpr)); h = Math.max(1, Math.round(window.innerHeight * dpr));
      canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); aspect = w / h;
      const f = 1 / Math.tan(FOV / 2), nr = 1, fr = 60;
      gl.uniformMatrix4fv(uProj, false, new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) / (nr - fr), -1, 0, 0, (2 * fr * nr) / (nr - fr), 0]));
      small = window.innerWidth < 720 ? 0.75 : 1;
      const want = window.innerWidth < 720 ? 5 : 9;
      if (coins.length !== want) coins = makeCoins(want);
    };
    resize();

    const light = () => document.documentElement.dataset.theme === 'light';
    let raf = 0, last = performance.now(), alive = true, ready = false;
    const draw = (now: number, move: boolean) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const scroll = window.scrollY / Math.max(1, window.innerHeight);
      const dim = light() ? 0.55 : 1;
      for (const c of [...coins].sort((a, b) => a.z - b.z)) {      // far first
        const near = Math.min(1, Math.max(0, (c.z + 26) / 14));
        if (move) { c.x = wrap(c.x + c.vx * dt); c.y = wrap(c.y + c.vy * dt); c.ang += c.spin * 0.7 * dt; }
        const half = -c.z * Math.tan(FOV / 2);
        const sy = wrap(c.y + scroll * (0.12 + near * 0.35));
        const spin = axisAngle(c.ax, c.ay, c.az, c.ang);
        const r = c.tilt.map((_, i) => { const row = Math.floor(i / 3), col = i % 3; return spin[row * 3]! * c.tilt[col]! + spin[row * 3 + 1]! * c.tilt[3 + col]! + spin[row * 3 + 2]! * c.tilt[6 + col]!; });
        gl.uniformMatrix3fv(uRot, false, cols(r));
        gl.uniform3f(uAt, c.x * half * aspect, sy * half, c.z);
        gl.uniform1f(uSize, (0.39 + near * 0.18) * small);   // medium-small coins (owner)
        gl.uniform2f(uCell, (c.cell % 4) * 0.25, Math.floor(c.cell / 4) * 0.5);
        gl.uniform1f(uAlpha, (0.2 + near * 0.32) * dim);
        gl.uniform1f(uSoft, (1 - near) * 1.5);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
    };
    const loop = (now: number) => {
      if (!alive || document.hidden) return;
      if (still()) { draw(now, false); return; }
      draw(now, true);
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!ready || !alive || document.hidden) return; cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(loop); };

    void loadAtlas().then((atlas) => {
      if (!alive || gl.isContextLost()) return;
      const tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      ready = true; canvas.dataset.ready = 'true';
      start();
    });

    let resizeTimer = 0;
    const onResize = () => { window.clearTimeout(resizeTimer); resizeTimer = window.setTimeout(() => { resize(); if (still()) draw(performance.now(), false); }, 150); };
    const onScroll = () => { if (ready && still()) draw(performance.now(), false); };
    const onVis = () => start();
    const onLost = (e: Event) => { e.preventDefault(); alive = false; cancelAnimationFrame(raf); canvas.dataset.ready = 'false'; };
    const mo = new MutationObserver(() => start());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fx', 'data-theme'] });
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    canvas.addEventListener('webglcontextlost', onLost);
    return () => {
      alive = false; cancelAnimationFrame(raf); window.clearTimeout(resizeTimer); mo.disconnect();
      window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVis); canvas.removeEventListener('webglcontextlost', onLost);
      gl.deleteBuffer(buf); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs);
      canvas.dataset.ready = 'false';
    };
  }, []);
  return <canvas ref={ref} className="coin-drift" aria-hidden="true" />;
}

'use client';
// Drawings of the Helogen chart, version 2 (owner's brief 2026-12-14): how every shape of lib/terminal/shapes.ts is
// drawn, in plain SVG over the candle canvas. Each shape is drawn twice: a wide invisible copy that the pointer can
// catch (select, move, right-click) and the visible one. Text is React text (escaped), never HTML.
import type { ReactNode } from 'react';
import { CHART_ICONS, isChartIcon } from '@/lib/terminal/chart-icons';
import { isImageData } from '@/lib/terminal/chart-images';
import { levelsOf, positionStats, positionSize, positionOutcome, forecastOutcome, anchoredVwap, volumeProfile, ghostCandles, barsIn, rangeStats, spanText, regression, type Shape, type Pt, type OhlcBar } from '@/lib/terminal/shapes';

export interface ShapeCtx {
  xOfT: (t: number) => number; tOfX: (x: number) => number; y: (p: number) => number; pOfY: (y: number) => number;
  /** Bars between two times (fractional). */
  barsBetween: (a: number, b: number) => number;
  plotW: number; H: number; digits: number;
  /** The chart's bars, oldest first (regression, volume profiles, positions that follow the price). */
  bars: readonly OhlcBar[];
  /** Pictures for the Image tool, kept in this browser only (id → checked data URL). */
  images?: Readonly<Record<string, string>>;
}

/** Point labels of the pattern and wave tools. */
const PATTERN_NAMES: Record<string, readonly string[]> = {
  xabcd: ['X', 'A', 'B', 'C', 'D'], cypher: ['X', 'A', 'B', 'C', 'D'], abcd: ['A', 'B', 'C', 'D'], triangle_pattern: ['A', 'B', 'C', 'D'],
  threedrives: ['', '1', 'A', '2', 'B', '3', ''], headshoulders: ['', 'LS', '', 'H', '', 'RS', ''],
  elliott: ['0', '1', '2', '3', '4', '5'], ellcorr: ['0', 'A', 'B', 'C'], elltri: ['0', 'A', 'B', 'C', 'D', 'E'],
  elldouble: ['0', 'W', 'X', 'Y'], elltriple: ['0', 'W', 'X', 'Y', 'X', 'Z'],
};
const DASH: Record<Shape['dash'], string | undefined> = { solid: undefined, dashed: '6 4', dotted: '1.5 3' };
const FIB_TIME = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
const GANN_FAN: readonly [number, string][] = [[8, '1/8'], [4, '1/4'], [3, '1/3'], [2, '1/2'], [1, '1/1'], [0.5, '2/1'], [1 / 3, '3/1'], [0.25, '4/1'], [0.125, '8/1']];

/** The two ends of the line through a and b, cut to the chart box; `back`/`fwd` extend it past a and past b. */
function clipLine(a: [number, number], b: [number, number], w: number, h: number, back: boolean, fwd: boolean): [number, number, number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (!dx && !dy) return [a[0], a[1], b[0], b[1]];
  let t0 = back ? -Infinity : 0, t1 = fwd ? Infinity : 1;
  const edge = (p: number, q: number) => { if (p === 0) return q >= 0; const r = q / p; if (p < 0) { if (r > t0) t0 = r; } else if (r < t1) t1 = r; return true; };
  // Liang–Barsky against a box a bit larger than the chart, so line caps never show at the edge.
  const pad = 2;
  if (back || fwd) {
    if (!edge(-dx, a[0] + pad) || !edge(dx, w + pad - a[0]) || !edge(-dy, a[1] + pad) || !edge(dy, h + pad - a[1])) return [a[0], a[1], b[0], b[1]];
    if (!back) t0 = Math.max(t0, 0); if (!fwd) t1 = Math.min(t1, 1);
    if (!Number.isFinite(t0)) t0 = 0; if (!Number.isFinite(t1)) t1 = 1;
  }
  return [a[0] + dx * t0, a[1] + dy * t0, a[0] + dx * t1, a[1] + dy * t1];
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const l = (d: number) => `${x2 - size * Math.cos(a + d)},${y2 - size * Math.sin(a + d)}`;
  return `M${l(0.45)}L${x2},${y2}L${l(-0.45)}`;
}

/** The visible drawing of one shape. */
export function shapeBody(s: Shape, c: ShapeCtx): ReactNode {
  const P = s.pts.map((q) => [c.xOfT(q.t), c.y(q.p)] as [number, number]);
  const [a, b, d3] = P;
  const stroke = { stroke: s.color, strokeWidth: s.width, strokeDasharray: DASH[s.dash], fill: 'none' } as const;
  const area = { fill: s.fill ? s.color : 'none', fillOpacity: 0.12, stroke: s.color, strokeWidth: s.width, strokeDasharray: DASH[s.dash] } as const;
  const label = (x: number, yy: number, text: string, anchor: 'start' | 'middle' | 'end' = 'start', key?: string | number) =>
    s.labels ? <text key={key} className="ht-shape__label" x={x} y={yy} textAnchor={anchor} fill={s.color}>{text}</text> : null;
  const fmt = (p: number) => p.toFixed(c.digits);
  const lv = levelsOf(s);
  const lvCol = (i: number) => s.lvc?.[i] ?? s.color;
  const seg = (k: string | number, x1: number, y1: number, x2: number, y2: number, extra: object = {}) => <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} {...stroke} {...extra} />;

  switch (s.kind) {
    case 'trend': case 'ray': case 'extended': {
      // Ray and extended line always run on; a trend line does when its settings say so.
      const back = s.kind === 'extended' || Boolean(s.extL), fwd = s.kind !== 'trend' || Boolean(s.extR);
      const [x1, y1, x2, y2] = back || fwd ? clipLine(a!, b!, c.plotW, c.H, back, fwd) : [a![0], a![1], b![0], b![1]];
      if (!s.stats) return seg(0, x1, y1, x2, y2);
      const r = rangeStats(s.pts[0]!, s.pts[1]!, c.digits, Math.round(c.barsBetween(s.pts[0]!.t, s.pts[1]!.t)));
      return <>{seg(0, x1, y1, x2, y2)}<text className="ht-shape__label" x={b![0] + 8} y={b![1] + 4} fill={s.color}>{`${r.diff} (${r.pct}), ${r.bars} bars`}</text></>;
    }
    case 'info': {
      const r = rangeStats(s.pts[0]!, s.pts[1]!, c.digits, Math.round(c.barsBetween(s.pts[0]!.t, s.pts[1]!.t)));
      const ang = (Math.atan2(a![1] - b![1], b![0] - a![0]) * 180) / Math.PI;
      const [ix1, iy1, ix2, iy2] = s.extL || s.extR ? clipLine(a!, b!, c.plotW, c.H, Boolean(s.extL), Boolean(s.extR)) : [a![0], a![1], b![0], b![1]];
      return <>{seg(0, ix1, iy1, ix2, iy2)}{label(b![0] + 8, b![1] - 18, `${r.diff} (${r.pct})`, 'start', 1)}{label(b![0] + 8, b![1] - 4, `${r.bars} bars, ${spanText(s.pts[1]!.t - s.pts[0]!.t)}, ${ang.toFixed(1)}°`, 'start', 2)}</>;
    }
    case 'angle': {
      const ang = Math.atan2(a![1] - b![1], b![0] - a![0]);
      const r = 40;
      const ex = a![0] + r * Math.cos(-ang), ey = a![1] + r * Math.sin(-ang);
      return <>{seg(0, a![0], a![1], b![0], b![1])}{seg(1, a![0], a![1], a![0] + r + 20, a![1], { strokeDasharray: '3 3' })}
        <path d={`M${a![0] + r},${a![1]}A${r},${r} 0 0 ${ang > 0 ? 0 : 1} ${ex},${ey}`} {...stroke} />
        {label(a![0] + r + 6, a![1] + (ang > 0 ? -6 : 14), `${((ang * 180) / Math.PI).toFixed(1)}°`)}</>;
    }
    case 'hline': return <>{seg(0, 0, a![1], c.plotW, a![1])}{label(6, a![1] - 4, fmt(s.pts[0]!.p))}</>;
    case 'hray': return <>{seg(0, a![0], a![1], c.plotW, a![1])}{label(a![0] + 6, a![1] - 4, fmt(s.pts[0]!.p))}</>;
    case 'vline': return seg(0, a![0], 0, a![0], c.H);
    case 'crossline': return <>{seg(0, 0, a![1], c.plotW, a![1])}{seg(1, a![0], 0, a![0], c.H)}</>;
    case 'channel': {
      // Parallel channel: the line a–b and a parallel one through the third point, with the middle dashed.
      const off = d3![1] - (a![1] + ((b![1] - a![1]) * (d3![0] - a![0])) / ((b![0] - a![0]) || 1));
      return <>
        <path d={`M${a![0]},${a![1]}L${b![0]},${b![1]}L${b![0]},${b![1] + off}L${a![0]},${a![1] + off}Z`} fill={s.fill ? s.color : 'none'} fillOpacity={0.1} stroke="none" />
        {seg(0, a![0], a![1], b![0], b![1])}{seg(1, a![0], a![1] + off, b![0], b![1] + off)}{seg(2, a![0], a![1] + off / 2, b![0], b![1] + off / 2, { strokeDasharray: '4 4', strokeWidth: 1 })}</>;
    }
    case 'regression': {
      // Least-squares line of the closes between the two times, with the channel at ±2 standard deviations.
      const r = regression(c.bars, s.pts[0]!.t, s.pts[1]!.t);
      if (!r) return seg(0, a![0], a![1], b![0], b![1], { strokeDasharray: '4 4' });
      const x0 = c.xOfT(r.t0), x1 = c.xOfT(r.t1), dv = 2 * r.sd;
      const up = [c.y(r.p0 + dv), c.y(r.p1 + dv)], dn = [c.y(r.p0 - dv), c.y(r.p1 - dv)];
      return <>
        {s.fill ? <path d={`M${x0},${up[0]}L${x1},${up[1]}L${x1},${dn[1]}L${x0},${dn[0]}Z`} fill={s.color} fillOpacity={0.08} stroke="none" /> : null}
        {seg('m', x0, c.y(r.p0), x1, c.y(r.p1), { strokeDasharray: '6 4' })}{seg('u', x0, up[0]!, x1, up[1]!)}{seg('d', x0, dn[0]!, x1, dn[1]!)}
        {label(x1 + 4, c.y(r.p1) + 4, `${r.n} bars, σ ${fmt(r.sd)}`)}
      </>;
    }
    case 'flattop': {
      // A trend line and a flat line at the third point's price over the same time span.
      const x1 = Math.min(a![0], b![0]), x2 = Math.max(a![0], b![0]);
      return <>
        {s.fill ? <path d={`M${a![0]},${a![1]}L${b![0]},${b![1]}L${b![0]},${d3![1]}L${a![0]},${d3![1]}Z`} fill={s.color} fillOpacity={0.1} stroke="none" /> : null}
        {seg(0, a![0], a![1], b![0], b![1])}{seg(1, x1, d3![1], x2, d3![1])}</>;
    }
    case 'disjoint': {
      // Two lines over the same span: a–b, and one through the third point that leans the opposite way.
      const dy = b![1] - a![1];
      const q1: [number, number] = [a![0], d3![1]], q2: [number, number] = [b![0], d3![1] - dy];
      return <>
        {s.fill ? <path d={`M${a![0]},${a![1]}L${b![0]},${b![1]}L${q2[0]},${q2[1]}L${q1[0]},${q1[1]}Z`} fill={s.color} fillOpacity={0.1} stroke="none" /> : null}
        {seg(0, a![0], a![1], b![0], b![1])}{seg(1, q1[0], q1[1], q2[0], q2[1])}</>;
    }
    case 'pitchfork': case 'schiff': case 'modschiff': case 'insidepf': {
      // Andrews' pitchfork: the median line runs from the origin through the middle of points 2 and 3; the tines run
      // through points 2 and 3 parallel to it. Schiff: origin halfway up from point 1 to point 2. Modified Schiff and
      // inside: origin halfway between points 1 and 2 in time and price; the inside fork also shows the half-way lines.
      const o: [number, number] = s.kind === 'pitchfork' ? a! : s.kind === 'schiff' ? [a![0], (a![1] + b![1]) / 2] : [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];
      const m: [number, number] = [(b![0] + d3![0]) / 2, (b![1] + d3![1]) / 2];
      const vx = m[0] - o[0], vy = m[1] - o[1];
      const ray = (from: [number, number], k: string | number, extra: object = {}) => { const [x1, y1, x2, y2] = clipLine(from, [from[0] + vx, from[1] + vy], c.plotW, c.H, false, true); return seg(k, x1, y1, x2, y2, extra); };
      const far = (from: [number, number]) => clipLine(from, [from[0] + vx, from[1] + vy], c.plotW, c.H, false, true);
      const fb = far(b!), fc = far(d3!);
      const half = (t: number): [number, number] => [b![0] + (m[0] - b![0]) * t, b![1] + (m[1] - b![1]) * t];
      return <>
        {s.fill ? <path d={`M${b![0]},${b![1]}L${fb[2]},${fb[3]}L${fc[2]},${fc[3]}L${d3![0]},${d3![1]}Z`} fill={s.color} fillOpacity={0.08} stroke="none" /> : null}
        {s.kind !== 'pitchfork' ? seg('o', a![0], a![1], o[0], o[1], { strokeDasharray: '3 3', strokeWidth: 1 }) : null}
        {seg('h', b![0], b![1], d3![0], d3![1])}
        {seg('om', o[0], o[1], m[0], m[1])}{ray(m, 'm')}{ray(b!, 'b')}{ray(d3!, 'c')}
        {s.kind === 'insidepf' ? <>{ray(half(0.5), 'i1', { strokeDasharray: '4 4', strokeWidth: 1 })}{ray([d3![0] + (m[0] - d3![0]) * 0.5, d3![1] + (m[1] - d3![1]) * 0.5], 'i2', { strokeDasharray: '4 4', strokeWidth: 1 })}</> : null}
      </>;
    }
    case 'fib': case 'fibext': {
      // Retracement: levels between the two points. Trend-based extension: the move a→b laid off from the third point.
      const base = s.kind === 'fib' ? s.pts[1]!.p : s.pts[2]!.p;
      const move = s.kind === 'fib' ? s.pts[0]!.p - s.pts[1]!.p : s.pts[1]!.p - s.pts[0]!.p;
      const x1 = Math.min(...P.slice(s.kind === 'fib' ? 0 : 2).map((q) => q[0])), x2 = c.plotW;
      const ys = lv.map((l) => c.y(base + move * l));
      return <>
        {s.kind === 'fibext' ? <>{seg('ab', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}{seg('bc', b![0], b![1], d3![0], d3![1], { strokeDasharray: '4 4', strokeWidth: 1 })}</> : seg('d', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        {s.fill ? ys.slice(1).map((yy, i) => <rect key={`f${i}`} x={x1} width={Math.max(0, x2 - x1)} y={Math.min(yy, ys[i]!)} height={Math.abs(yy - ys[i]!)} fill={lvCol(i + 1)} fillOpacity={0.05 + (i % 2) * 0.05} />) : null}
        {ys.map((yy, i) => <g key={i}>{seg(`l${i}`, x1, yy, x2, yy, { strokeWidth: 1, stroke: lvCol(i) })}{s.labels ? <text className="ht-shape__label" x={x1 + 4} y={yy - 3} fill={lvCol(i)}>{`${lv[i]} (${fmt(base + move * lv[i]!)})`}</text> : null}</g>)}
      </>;
    }
    case 'fibchannel': {
      const off = d3![1] - (a![1] + ((b![1] - a![1]) * (d3![0] - a![0])) / ((b![0] - a![0]) || 1));
      return <>{lv.map((l, i) => { const [x1, y1, x2, y2] = clipLine([a![0], a![1] + off * l], [b![0], b![1] + off * l], c.plotW, c.H, false, true); return <g key={i}>{seg(i, x1, y1, x2, y2, { strokeWidth: l === 0 || l === 1 ? s.width : 1 })}{label(x1 + 4, y1 - 3, String(l))}</g>; })}</>;
    }
    case 'fibtime': {
      const dx = b![0] - a![0];
      return <>{FIB_TIME.map((n, i) => { const x = a![0] + dx * n; return x < -2 || x > c.plotW + 2 ? null : <g key={i}>{seg(i, x, 0, x, c.H, { strokeWidth: 1 })}{label(x + 3, c.H - 6, String(n))}</g>; })}</>;
    }
    case 'fibtrendtime': {
      const dx = b![0] - a![0];
      return <>{seg('ab', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}{seg('bc', b![0], b![1], d3![0], d3![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        {lv.map((l, i) => { const x = d3![0] + dx * l; return x < -2 || x > c.plotW + 2 ? null : <g key={i}>{seg(i, x, 0, x, c.H, { strokeWidth: 1 })}{label(x + 3, c.H - 6, String(l))}</g>; })}</>;
    }
    case 'fibfan': case 'pitchfan': {
      // Speed resistance fan: rays from the first point through the levels of the second point's height.
      // Pitchfan: rays from the first point through the levels of the line between the other two.
      const ends = s.kind === 'fibfan' ? lv.map((l) => [b![0], a![1] + (b![1] - a![1]) * l] as [number, number]) : lv.map((l) => [b![0] + (d3![0] - b![0]) * l, b![1] + (d3![1] - b![1]) * l] as [number, number]);
      return <>{s.kind === 'pitchfan' ? seg('bc', b![0], b![1], d3![0], d3![1], { strokeWidth: 1 }) : seg('ab', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        {ends.map((e, i) => { const [x1, y1, x2, y2] = clipLine(a!, e, c.plotW, c.H, false, true); return <g key={i}>{seg(i, x1, y1, x2, y2, { strokeWidth: 1 })}{label(e[0] + 4, e[1] - 3, String(lv[i]))}</g>; })}</>;
    }
    case 'fibcircles': case 'fibarcs': {
      const center = s.kind === 'fibcircles' ? a! : b!;
      const r0 = Math.hypot(b![0] - a![0], b![1] - a![1]);
      const up = b![1] < a![1];
      return <>{seg('d', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        {lv.map((l, i) => { const r = r0 * l; return <g key={i}>{s.kind === 'fibcircles' ? <circle cx={center[0]} cy={center[1]} r={r} {...stroke} strokeWidth={1} />
          : <path d={`M${center[0] - r},${center[1]}A${r},${r} 0 0 ${up ? 0 : 1} ${center[0] + r},${center[1]}`} {...stroke} strokeWidth={1} />}{label(center[0] + 3, center[1] + (up ? 1 : -1) * r + (up ? 12 : -3), String(l))}</g>; })}</>;
    }
    case 'fibspiral': {
      // Golden spiral from the first point, sized by the distance to the second (quarter turns, ratio 1.618).
      const r0 = Math.max(2, Math.hypot(b![0] - a![0], b![1] - a![1]));
      const a0 = Math.atan2(b![1] - a![1], b![0] - a![0]);
      const pts: string[] = [];
      for (let k = -1200; k <= 900; k += 12) { const th = k / 100; const r = r0 * Math.pow(1.618, (th * 2) / Math.PI - 3); pts.push(`${a![0] + r * Math.cos(a0 + th)},${a![1] + r * Math.sin(a0 + th)}`); }
      return <>{seg('d', a![0], a![1], b![0], b![1], { strokeDasharray: '4 4', strokeWidth: 1 })}<polyline points={pts.join(' ')} {...stroke} /></>;
    }
    case 'fibwedge': {
      const r1 = Math.hypot(b![0] - a![0], b![1] - a![1]);
      const t1 = Math.atan2(b![1] - a![1], b![0] - a![0]), t2 = Math.atan2(d3![1] - a![1], d3![0] - a![0]);
      const sweep = ((t2 - t1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      return <>{seg('ab', a![0], a![1], b![0], b![1])}{seg('ac', a![0], a![1], a![0] + r1 * Math.cos(t2), a![1] + r1 * Math.sin(t2))}
        {lv.map((l, i) => { const r = r1 * l; return <g key={i}><path d={`M${a![0] + r * Math.cos(t1)},${a![1] + r * Math.sin(t1)}A${r},${r} 0 0 ${sweep > 0 ? 1 : 0} ${a![0] + r * Math.cos(t1 + sweep)},${a![1] + r * Math.sin(t1 + sweep)}`} {...stroke} strokeWidth={1} />{label(a![0] + r * Math.cos(t1) + 4, a![1] + r * Math.sin(t1) - 3, String(l))}</g>; })}</>;
    }
    case 'gannbox': case 'gannsq': case 'gannsqfixed': {
      // Box from the two corners (fixed square: 60 px from the point), grid at the levels, diagonals.
      const x1 = a![0], y1 = a![1];
      const x2 = s.kind === 'gannsqfixed' ? x1 + 120 : b![0];
      const y2 = s.kind === 'gannsqfixed' ? y1 - 120 : s.kind === 'gannsq' ? y1 - Math.sign(y1 - b![1] || 1) * Math.abs(x2 - x1) : b![1];
      const L = s.kind === 'gannbox' ? lv : [0, 0.25, 0.5, 0.75, 1];
      return <>
        {s.fill ? <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} fill={s.color} fillOpacity={0.06} /> : null}
        {L.map((l, i) => <g key={`h${i}`}>{seg(`h${i}`, x1, y1 + (y2 - y1) * l, x2, y1 + (y2 - y1) * l, { strokeWidth: 1 })}{seg(`v${i}`, x1 + (x2 - x1) * l, y1, x1 + (x2 - x1) * l, y2, { strokeWidth: 1 })}
          {s.kind === 'gannbox' ? label(x2 + 4, y1 + (y2 - y1) * l + 3, String(l)) : null}</g>)}
        {s.kind !== 'gannbox' ? <>{seg('d1', x1, y1, x2, y2)}{seg('d2', x1, y2, x2, y1)}
          <path d={`M${x1},${y1 + (y2 - y1) / 2}A${Math.abs(x2 - x1) / 2},${Math.abs(y2 - y1) / 2} 0 0 ${y2 < y1 ? 1 : 0} ${x2},${y1 + (y2 - y1) / 2}`} {...stroke} strokeWidth={1} /></> : null}
      </>;
    }
    case 'gannfan': {
      const dx = b![0] - a![0], dy = b![1] - a![1];
      return <>{GANN_FAN.map(([k, name], i) => { const e: [number, number] = [a![0] + dx, a![1] + dy / k]; const [x1, y1, x2, y2] = clipLine(a!, e, c.plotW, c.H, false, true); return <g key={i}>{seg(i, x1, y1, x2, y2, { strokeWidth: k === 1 ? s.width : 1 })}{label(e[0] + 4, e[1] - 3, name)}</g>; })}</>;
    }
    case 'xabcd': case 'cypher': case 'abcd': case 'triangle_pattern': case 'threedrives': case 'headshoulders':
    case 'elliott': case 'ellcorr': case 'elltri': case 'elldouble': case 'elltriple': {
      const names = PATTERN_NAMES[s.kind] ?? [];
      const wave = s.kind.startsWith('ell');
      const ratio = (i: number, j: number, k: number) => { const r = Math.abs(s.pts[k]!.p - s.pts[j]!.p) / (Math.abs(s.pts[j]!.p - s.pts[i]!.p) || 1); return r.toFixed(3); };
      // Dashed legs with the ratio between moves (harmonic patterns): XB, AC, BD, XD.
      const leg = (i: number, j: number, text: string, k: string) => P[i] && P[j] ? <g key={k}>{seg(k, P[i]![0], P[i]![1], P[j]![0], P[j]![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        {label((P[i]![0] + P[j]![0]) / 2, (P[i]![1] + P[j]![1]) / 2 - 4, text, 'middle')}</g> : null;
      const neck = s.kind === 'headshoulders' && P.length === 7 ? clipLine(P[2]!, P[4]!, c.plotW, c.H, true, true) : null;
      return <>
        {(s.kind === 'xabcd' || s.kind === 'cypher') && P.length === 5 ? <>
          {<><path d={`M${P[0]![0]},${P[0]![1]}L${P[1]![0]},${P[1]![1]}L${P[2]![0]},${P[2]![1]}Z`} fill={s.color} fillOpacity={0.1} stroke="none" /><path d={`M${P[2]![0]},${P[2]![1]}L${P[3]![0]},${P[3]![1]}L${P[4]![0]},${P[4]![1]}Z`} fill={s.color} fillOpacity={0.1} stroke="none" /></>}
          {leg(0, 2, ratio(0, 1, 2), 'xb')}{leg(1, 3, ratio(1, 2, 3), 'ac')}{leg(2, 4, ratio(2, 3, 4), 'bd')}{leg(0, 4, ratio(0, 1, 4), 'xd')}</> : null}
        {s.kind === 'abcd' && P.length === 4 ? <>{leg(0, 2, ratio(0, 1, 2), 'ac')}{leg(1, 3, ratio(1, 2, 3), 'bd')}</> : null}
        {s.kind === 'threedrives' && P.length === 7 ? <>{leg(1, 3, ratio(2, 1, 3), 'd12')}{leg(3, 5, ratio(4, 3, 5), 'd23')}</> : null}
        {s.kind === 'headshoulders' && P.length === 7 ? <>
          {s.fill ? <path d={`M${P.map((q) => q.join(',')).join('L')}Z`} fill={s.color} fillOpacity={0.1} stroke="none" /> : null}
          {neck ? seg('neck', neck[0], neck[1], neck[2], neck[3], { strokeDasharray: '6 4', strokeWidth: 1 }) : null}</> : null}
        <polyline points={P.map((q) => q.join(',')).join(' ')} {...stroke} />
        {P.map((q, i) => {
          const name = names[i];
          if (!name) return null;
          const up = P[i + 1] ? q[1] < P[i + 1]![1] : P[i - 1] ? q[1] < P[i - 1]![1] : true;
          const yy = q[1] + (up ? -10 : 18);
          return wave
            ? <g key={i}><circle cx={q[0]} cy={yy - 4} r={9} fill="none" stroke={s.color} strokeWidth={1} /><text className="ht-shape__label" x={q[0]} y={yy} textAnchor="middle" fill={s.color}>{name}</text></g>
            : <text key={i} className="ht-shape__label" x={q[0]} y={yy} textAnchor="middle" fill={s.color}>{name}</text>;
        })}
      </>;
    }
    case 'cyclic': {
      // Cyclic lines: the first span repeated to the right edge.
      const dx = Math.abs(b![0] - a![0]);
      const xs: number[] = [];
      if (dx >= 2) for (let x = Math.min(a![0], b![0]), k = 0; x <= c.plotW + 2 && k < 400; x += dx, k++) xs.push(x);
      return <>{xs.map((x, i) => seg(i, x, 0, x, c.H, { strokeWidth: i < 2 ? s.width : 1 }))}{seg('ab', a![0], a![1], b![0], a![1], { strokeDasharray: '4 4', strokeWidth: 1 })}</>;
    }
    case 'timecycles': {
      // Time cycles: half-ellipses on the first point's level, one per cycle, repeated to the right edge.
      const dx = Math.abs(b![0] - a![0]), hgt = Math.max(12, Math.abs(b![1] - a![1]));
      const arcs: ReactNode[] = [];
      if (dx >= 2) for (let x = Math.min(a![0], b![0]), k = 0; x <= c.plotW + dx && k < 400; x += dx, k++) arcs.push(<path key={k} d={`M${x},${a![1]}A${dx / 2},${hgt} 0 0 1 ${x + dx},${a![1]}`} {...stroke} strokeWidth={k ? 1 : s.width} />);
      return <>{arcs}</>;
    }
    case 'sine': {
      // Sine line: the first point is a peak (or trough), the second the next trough (or peak); drawn across the chart.
      const dx = b![0] - a![0];
      if (Math.abs(dx) < 2) return seg(0, a![0], a![1], b![0], b![1]);
      const mid = (a![1] + b![1]) / 2, amp = (a![1] - b![1]) / 2;
      const pts: string[] = [];
      for (let x = 0; x <= c.plotW; x += 3) pts.push(`${x},${mid + amp * Math.cos((Math.PI * (x - a![0])) / dx)}`);
      return <polyline points={pts.join(' ')} {...stroke} />;
    }
    case 'rect': return <rect x={Math.min(a![0], b![0])} y={Math.min(a![1], b![1])} width={Math.abs(b![0] - a![0])} height={Math.abs(b![1] - a![1])} {...area} />;
    case 'rotrect': {
      // a–b is one side; the third point sets the width at right angles to it.
      const vx = b![0] - a![0], vy = b![1] - a![1], len = Math.hypot(vx, vy) || 1;
      const nx = -vy / len, ny = vx / len;
      const w = (d3![0] - a![0]) * nx + (d3![1] - a![1]) * ny;
      return <path d={`M${a![0]},${a![1]}L${b![0]},${b![1]}L${b![0] + nx * w},${b![1] + ny * w}L${a![0] + nx * w},${a![1] + ny * w}Z`} {...area} />;
    }
    case 'circle': return <circle cx={a![0]} cy={a![1]} r={Math.hypot(b![0] - a![0], b![1] - a![1])} {...area} />;
    case 'ellipse': return <ellipse cx={(a![0] + b![0]) / 2} cy={(a![1] + b![1]) / 2} rx={Math.abs(b![0] - a![0]) / 2} ry={Math.abs(b![1] - a![1]) / 2} {...area} />;
    case 'triangle': return <path d={`M${a![0]},${a![1]}L${b![0]},${b![1]}L${d3![0]},${d3![1]}Z`} {...area} />;
    case 'arc': {
      // The circle through the three points, drawn from the first to the third through the second.
      const [x1, y1] = a!, [x2, y2] = b!, [x3, y3] = d3!;
      const dd = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
      if (Math.abs(dd) < 1e-6) return seg(0, x1, y1, x3, y3);
      const ux = ((x1 ** 2 + y1 ** 2) * (y2 - y3) + (x2 ** 2 + y2 ** 2) * (y3 - y1) + (x3 ** 2 + y3 ** 2) * (y1 - y2)) / dd;
      const uy = ((x1 ** 2 + y1 ** 2) * (x3 - x2) + (x2 ** 2 + y2 ** 2) * (x1 - x3) + (x3 ** 2 + y3 ** 2) * (x2 - x1)) / dd;
      const r = Math.hypot(x1 - ux, y1 - uy);
      const cross = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
      const ang = (x: number, yy: number) => Math.atan2(yy - uy, x - ux);
      const sweep = cross > 0 ? 1 : 0;
      let span = ang(x3, y3) - ang(x1, y1);
      if (sweep) { while (span < 0) span += 2 * Math.PI; } else { while (span > 0) span -= 2 * Math.PI; }
      return <path d={`M${x1},${y1}A${r},${r} 0 ${Math.abs(span) > Math.PI ? 1 : 0} ${sweep} ${x3},${y3}`} {...stroke} />;
    }
    case 'curve': return <path d={`M${a![0]},${a![1]}Q${b![0]},${b![1]} ${d3![0]},${d3![1]}`} {...stroke} />;
    case 'doublecurve': {
      // An S curve: from the first point bending through the second, then the mirror bend into the third.
      const mx = (a![0] + d3![0]) / 2, my = (a![1] + d3![1]) / 2;
      return <path d={`M${a![0]},${a![1]}Q${b![0]},${b![1]} ${mx},${my}T${d3![0]},${d3![1]}`} {...stroke} />;
    }
    case 'polyline': return <polyline points={P.map((q) => q.join(',')).join(' ')} {...stroke} />;
    case 'path': { const e = P[P.length - 1]!, f = P[P.length - 2]!; return <><polyline points={P.map((q) => q.join(',')).join(' ')} {...stroke} /><path d={arrowHead(f[0], f[1], e[0], e[1], 10 + s.width * 2)} {...stroke} /></>; }
    case 'brush': return <polyline points={P.map((q) => q.join(',')).join(' ')} {...stroke} strokeLinecap="round" strokeLinejoin="round" />;
    case 'highlighter': return <polyline points={P.map((q) => q.join(',')).join(' ')} {...stroke} strokeWidth={s.width * 5} strokeOpacity={0.35} strokeLinecap="round" strokeLinejoin="round" />;
    case 'text': return <text className="ht-shape__text" x={a![0]} y={a![1]} fill={s.textColor ?? s.color} fontSize={s.size ?? 14}>{lines(s.text || '…', a![0], s.size ?? 14)}</text>;
    case 'anchored': {
      const x = (s.at?.x ?? 0.1) * c.plotW, yy = (s.at?.y ?? 0.1) * c.H;
      return <text className="ht-shape__text" x={x} y={yy} fill={s.textColor ?? s.color} fontSize={s.size ?? 14}>{lines(s.text || '…', x, s.size ?? 14)}</text>;
    }
    case 'note': return <g><path d={`M${a![0]},${a![1]}l-7,-12a8,8 0 1 1 14,0z`} fill={s.color} stroke="none" /><circle cx={a![0]} cy={a![1] - 17} r={3} fill="#fff" />
      {s.text ? <text className="ht-shape__text" x={a![0] + 12} y={a![1] - 14} fill={s.textColor ?? s.color} fontSize={s.size ?? 14}>{lines(s.text, a![0] + 12, s.size ?? 14)}</text> : null}</g>;
    case 'callout': {
      const n = (s.text || '…').split('\n');
      const fs = s.size ?? 14, w = Math.max(...n.map((x) => x.length)) * fs * 0.6 + 16, h = n.length * fs * 1.3 + 10;
      return <g><line x1={a![0]} y1={a![1]} x2={b![0]} y2={b![1]} stroke={s.color} strokeWidth={s.width} /><rect x={b![0]} y={b![1] - h / 2} width={w} height={h} rx={4} fill={s.color} fillOpacity={0.9} stroke={s.color} />
        <text className="ht-shape__text" x={b![0] + 8} y={b![1] - h / 2 + fs + 2} fill={s.textColor ?? '#FFFFFF'} fontSize={fs}>{lines(s.text || '…', b![0] + 8, fs)}</text></g>;
    }
    case 'pricenote': {
      // A line from the price point to a label that shows that price.
      const tx = fmt(s.pts[0]!.p), w = tx.length * 7.4 + 14;
      return <g><line x1={a![0]} y1={a![1]} x2={b![0]} y2={b![1]} {...stroke} /><circle cx={a![0]} cy={a![1]} r={3} fill={s.color} />
        <rect x={b![0]} y={b![1] - 11} width={w} height={22} rx={3} fill={s.color} /><text className="ht-shape__label ht-shape__label--on" x={b![0] + 7} y={b![1] + 4} fill="#fff">{tx}</text></g>;
    }
    case 'pin': {
      const fs = s.size ?? 14, n = (s.text || '').split('\n'), w = Math.max(...n.map((x) => x.length)) * fs * 0.6 + 16, h = n.length * fs * 1.3 + 10;
      return <g><path d={`M${a![0]},${a![1]}l-8,-14a10,10 0 1 1 16,0z`} fill={s.color} stroke="none" /><circle cx={a![0]} cy={a![1] - 21} r={4} fill="#fff" />
        {s.text ? <><rect x={a![0] - w / 2} y={a![1] - 38 - h} width={w} height={h} rx={4} fill="#1E222D" stroke={s.color} />
          <text className="ht-shape__text" x={a![0] - w / 2 + 8} y={a![1] - 38 - h + fs + 2} fill={s.textColor ?? '#D1D4DC'} fontSize={fs}>{lines(s.text, a![0] - w / 2 + 8, fs)}</text></> : null}</g>;
    }
    case 'comment': {
      const fs = s.size ?? 14, n = (s.text || '…').split('\n'), w = Math.max(...n.map((x) => x.length)) * fs * 0.6 + 18, h = n.length * fs * 1.3 + 12;
      const x0 = a![0], y0 = a![1] - h - 10;
      return <g><path d={`M${x0},${a![1]}l6,-10h${w - 6}a4,4 0 0 0 4,-4v-${h - 8}a4,4 0 0 0 -4,-4h-${w - 8}a4,4 0 0 0 -4,4v${h - 4}z`} fill={s.color} fillOpacity={0.9} stroke={s.color} />
        <text className="ht-shape__text" x={x0 + 9} y={y0 + fs + 4} fill={s.textColor ?? '#FFFFFF'} fontSize={fs}>{lines(s.text || '…', x0 + 9, fs)}</text></g>;
    }
    case 'signpost': {
      // A pole from the point up to a sign that holds the text.
      const fs = s.size ?? 14, tx = (s.text || '…').split('\n')[0]!, w = tx.length * fs * 0.6 + 22, top = a![1] - 64;
      return <g><line x1={a![0]} y1={a![1]} x2={a![0]} y2={top} stroke={s.color} strokeWidth={2} /><circle cx={a![0]} cy={a![1]} r={3} fill={s.color} />
        <path d={`M${a![0] - w / 2},${top - 12}h${w - 8}l8,12 -8,12h-${w - 8}z`} fill={s.color} />
        <text className="ht-shape__text" x={a![0] - w / 2 + 7} y={top + fs * 0.35} fill={s.textColor ?? '#FFFFFF'} fontSize={fs}>{tx}</text></g>;
    }
    case 'table': {
      // Rows on new lines (or after ";"), cells after "|" or ",".
      const fs = s.size ?? 14, rows = (s.text || '…').split(/\n|;/).map((r) => r.split(/[|,]/).map((x) => x.trim())).slice(0, 12);
      const cols = Math.max(...rows.map((r) => r.length));
      const cw = Array.from({ length: cols }, (_, j) => Math.max(...rows.map((r) => (r[j] ?? '').length)) * fs * 0.6 + 16);
      const rh = fs * 1.6, W = cw.reduce((x, y) => x + y, 0), Hh = rh * rows.length;
      let cx = a![0];
      const xs = cw.map((w) => { const x = cx; cx += w; return x; });
      return <g><rect x={a![0]} y={a![1]} width={W} height={Hh} fill="#1E222D" fillOpacity={0.92} stroke={s.color} />
        {rows.map((r, i) => <g key={i}>{i > 0 ? <line x1={a![0]} x2={a![0] + W} y1={a![1] + i * rh} y2={a![1] + i * rh} stroke={s.color} strokeOpacity={0.5} /> : null}
          {r.map((v, j) => <text key={j} className="ht-shape__text" x={xs[j]! + 8} y={a![1] + i * rh + rh * 0.7} fill={i === 0 ? s.color : s.textColor ?? '#D1D4DC'} fontSize={fs} fontWeight={i === 0 ? 600 : 400}>{v}</text>)}</g>)}
        {xs.slice(1).map((x, j) => <line key={`c${j}`} x1={x} x2={x} y1={a![1]} y2={a![1] + Hh} stroke={s.color} strokeOpacity={0.5} />)}</g>;
    }
    case 'image': {
      const src = s.img ? c.images?.[s.img] : undefined;
      const x = Math.min(a![0], b![0]), yy = Math.min(a![1], b![1]), w = Math.max(1, Math.abs(b![0] - a![0])), h = Math.max(1, Math.abs(b![1] - a![1]));
      return src && isImageData(src)
        ? <image href={src} x={x} y={yy} width={w} height={h} preserveAspectRatio="xMidYMid meet" />
        : <g><rect x={x} y={yy} width={w} height={h} fill="none" stroke={s.color} strokeDasharray="4 4" />{label(x + 6, yy + 16, 'Picture not on this device')}</g>;
    }
    case 'icon': {
      if (!isChartIcon(s.icon)) return null;
      const k = ((s.size ?? 14) / 14) * 1.25;
      return <g transform={`translate(${a![0] - 12 * k},${a![1] - 12 * k}) scale(${k})`}><rect width={24} height={24} fill="transparent" stroke="none" />
        <path d={CHART_ICONS[s.icon]} fill="none" stroke={s.color} strokeWidth={Math.max(1.2, s.width) / k} strokeLinecap="round" strokeLinejoin="round" /></g>;
    }
    case 'pricelabel': { const tx = fmt(s.pts[0]!.p), w = tx.length * 7.4 + 14; return <g><path d={`M${a![0]},${a![1]}l8,-11h${w}v22h-${w}z`} fill={s.color} stroke="none" /><text className="ht-shape__label ht-shape__label--on" x={a![0] + 14} y={a![1] + 4} fill="#fff">{tx}</text></g>; }
    case 'arrow': return <><line x1={a![0]} y1={a![1]} x2={b![0]} y2={b![1]} {...stroke} /><path d={arrowHead(a![0], a![1], b![0], b![1], 10 + s.width * 2)} {...stroke} /></>;
    case 'arrowmarker': {
      // A solid block arrow from the first point to the second.
      const len = Math.hypot(b![0] - a![0], b![1] - a![1]);
      if (len < 1) return null;
      const ux = (b![0] - a![0]) / len, uy = (b![1] - a![1]) / len, nx = -uy, ny = ux;
      const hw = 5 + s.width * 2, head = Math.min(len * 0.45, hw * 3), hb = hw * 2.2;
      const bx = b![0] - ux * head, by = b![1] - uy * head;
      const q = [[a![0] + nx * hw, a![1] + ny * hw], [bx + nx * hw, by + ny * hw], [bx + nx * hb, by + ny * hb], [b![0], b![1]], [bx - nx * hb, by - ny * hb], [bx - nx * hw, by - ny * hw], [a![0] - nx * hw, a![1] - ny * hw]];
      return <polygon points={q.map((v) => v.join(',')).join(' ')} fill={s.color} fillOpacity={0.85} stroke={s.color} strokeWidth={1} />;
    }
    case 'arrowup': return <path d={`M${a![0]},${a![1]}l9,12h-5v10h-8v-10h-5z`} fill={s.color} stroke="none" />;
    case 'arrowdown': return <path d={`M${a![0]},${a![1]}l9,-12h-5v-10h-8v10h-5z`} fill={s.color} stroke="none" />;
    case 'flag': return <g><line x1={a![0]} y1={a![1]} x2={a![0]} y2={a![1] - 26} stroke={s.color} strokeWidth={2} /><path d={`M${a![0]},${a![1] - 26}h16l-4,6 4,6h-16z`} fill={s.color} stroke="none" /></g>;
    case 'emoji': return <text className="ht-draw-emoji" x={a![0]} y={a![1]} textAnchor="middle" dominantBaseline="central">{s.emoji}</text>;
    case 'long': case 'short': {
      // Entry, target and stop boxes; the real bars after the entry decide what happened (target, stop, still open),
      // shown as a dashed path to that bar and a darker part of the box. Size from account × risk ÷ stop distance.
      const [e, tg, st] = P as [[number, number], [number, number], [number, number]];
      const x1 = Math.min(e[0], tg[0]), x2 = Math.max(e[0], tg[0]);
      const ps = positionStats(s, c.digits), sz = positionSize(s), out = positionOutcome(s, c.bars);
      const box = (y1: number, y2: number, col: string, k: string, op = 0.2) => <rect key={k} x={x1} width={Math.max(1, x2 - x1)} y={Math.min(y1, y2)} height={Math.abs(y2 - y1)} fill={col} fillOpacity={op} stroke="none" />;
      const ox = out.at ? Math.min(x2, Math.max(x1, c.xOfT(out.at.t))) : null, oy = out.at ? c.y(out.at.p) : null;
      const pnlCol = out.pnl >= 0 ? '#089981' : '#F23645';
      const qty = sz.qty >= 100 ? sz.qty.toFixed(0) : sz.qty.toPrecision(3);
      const money = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
      const status = out.state === 'target' ? 'Target hit' : out.state === 'stop' ? 'Stop hit' : out.state === 'open' ? 'Open' : 'Waiting';
      const lx = (x1 + x2) / 2;
      // Colours and text the customer chose (floating bar): target and stop areas, label colour and size, own note.
      const tpc = s.tpc ?? '#089981', slc = s.slc ?? '#F23645', fs = s.size ?? 12;
      const note = s.text ? s.text.split('\n')[0]!.slice(0, 80) : '';
      const midY = e[1] + (tg[1] < e[1] ? 14 : -6) * (fs / 12);
      return <>
        {box(e[1], tg[1], tpc, 'tp')}{box(e[1], st[1], slc, 'sl')}
        {ox !== null && oy !== null ? <>{box(e[1], oy, pnlCol, 'run', 0.18)}<line x1={x1} y1={e[1]} x2={ox} y2={oy} stroke={pnlCol} strokeWidth={1} strokeDasharray="4 3" /></> : null}
        <line x1={x1} x2={x2} y1={e[1]} y2={e[1]} stroke="#787B86" strokeWidth={1} />
        {s.labels ? <>
          <text className="ht-shape__label" x={lx} y={tg[1] + (tg[1] < e[1] ? -6 : 14) * (fs / 12)} textAnchor="middle" fill={tpc} fontSize={fs}>{`Target: ${ps.target} (${ps.tPct}), Amount: ${money(sz.rewardAmt)}`}</text>
          <text className="ht-shape__label" x={lx} y={midY} textAnchor="middle" fill={s.textColor ?? '#B2B5BE'} fontSize={fs}>{`${status}, P&L: ${out.pnl >= 0 ? '+' : ''}${(out.pnl * sz.qty).toFixed(2)}, Qty: ${qty}, Risk/Reward: ${ps.ratio}`}</text>
          <text className="ht-shape__label" x={lx} y={st[1] + (st[1] > e[1] ? 14 : -6) * (fs / 12)} textAnchor="middle" fill={slc} fontSize={fs}>{`Stop: ${ps.stop} (${ps.sPct}), Amount: ${money(sz.riskAmt)}`}</text>
        </> : null}
        {note ? <text className="ht-shape__label ht-pos__note" x={lx} y={midY + (tg[1] < e[1] ? 1 : -1) * (fs + 4)} textAnchor="middle" fill={s.textColor ?? '#B2B5BE'} fontSize={fs}>{note}</text> : null}
      </>;
    }
    case 'forecast': {
      // Position forecast: from the source to the target; once the target time has passed it says whether the price got there.
      const r = rangeStats(s.pts[0]!, s.pts[1]!, c.digits, Math.round(c.barsBetween(s.pts[0]!.t, s.pts[1]!.t)));
      const res = forecastOutcome(s.pts[0]!, s.pts[1]!, c.bars);
      const col = res === 'success' ? '#089981' : res === 'failure' ? '#F23645' : s.color;
      const text = `${r.diff} (${r.pct}), ${r.bars} bars${res === 'waiting' ? '' : res === 'success' ? ', Success' : ', Failure'}`;
      return <>
        <line x1={a![0]} y1={a![1]} x2={b![0]} y2={b![1]} {...stroke} stroke={col} />
        <path d={arrowHead(a![0], a![1], b![0], b![1], 10 + s.width * 2)} {...stroke} stroke={col} />
        {seg('base', a![0], a![1], b![0], a![1], { strokeDasharray: '4 4', strokeWidth: 1 })}
        <rect x={b![0] + 6} y={b![1] - 11} width={text.length * 6.6 + 12} height={20} rx={3} fill={col} />
        <text className="ht-shape__label ht-shape__label--on" x={b![0] + 12} y={b![1] + 3} fill="#fff">{text}</text>
      </>;
    }
    case 'barspattern': {
      // Bars pattern: the real bars of the chosen range copied to the third point, drawn hollow (it is a drawing).
      const src = barsIn(c.bars, s.pts[0]!.t, s.pts[1]!.t);
      const xA = Math.min(a![0], b![0]), xB = Math.max(a![0], b![0]);
      const frame = <rect x={xA} y={0} width={Math.max(1, xB - xA)} height={c.H} fill={s.color} fillOpacity={0.04} stroke={s.color} strokeOpacity={0.4} strokeDasharray="3 4" />;
      if (!d3 || !src.length) return frame;
      const dt = s.pts[2]!.t - src[0]!.t, dp = s.pts[2]!.p - src[0]!.o;
      const slot = src.length > 1 ? Math.abs(c.xOfT(src[src.length - 1]!.t) - c.xOfT(src[0]!.t)) / (src.length - 1) : 8;
      const w = Math.max(1, slot * 0.6);
      return <>{frame}{src.map((q, i) => {
        const x = c.xOfT(q.t + dt), yo = c.y(q.o + dp), yc = c.y(q.c + dp);
        return <g key={i}><line x1={x} x2={x} y1={c.y(q.h + dp)} y2={c.y(q.l + dp)} stroke={s.color} strokeWidth={1} />
          <rect x={x - w / 2} y={Math.min(yo, yc)} width={w} height={Math.max(1, Math.abs(yc - yo))} fill={q.c >= q.o ? 'none' : s.color} fillOpacity={0.5} stroke={s.color} strokeWidth={1} /></g>;
      })}</>;
    }
    case 'ghostfeed': {
      const list = ghostCandles(s.pts, (p1, p2) => Math.abs(c.barsBetween(p1.t, p2.t)));
      return <>{list.map((q, i) => {
        const x0 = c.xOfT(q.t0), x1 = c.xOfT(q.t1), x = (x0 + x1) / 2, w = Math.max(1, Math.abs(x1 - x0) * 0.6);
        const yo = c.y(q.o), yc = c.y(q.c);
        return <g key={i} opacity={0.55}><line x1={x} x2={x} y1={c.y(q.h)} y2={c.y(q.l)} stroke={s.color} strokeWidth={1} />
          <rect x={x - w / 2} y={Math.min(yo, yc)} width={w} height={Math.max(1, Math.abs(yc - yo))} fill={q.c >= q.o ? 'none' : s.color} stroke={s.color} strokeWidth={1} /></g>;
      })}</>;
    }
    case 'sector': {
      // A slice of a circle: centre at the first point, from the second point round to the third's direction.
      const r = Math.hypot(b![0] - a![0], b![1] - a![1]);
      const t1 = Math.atan2(b![1] - a![1], b![0] - a![0]), t2 = Math.atan2(d3![1] - a![1], d3![0] - a![0]);
      const sweep = ((t2 - t1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      const ex = a![0] + r * Math.cos(t1 + sweep), ey = a![1] + r * Math.sin(t1 + sweep);
      const d = `M${a![0]},${a![1]}L${b![0]},${b![1]}A${r},${r} 0 0 ${sweep > 0 ? 1 : 0} ${ex},${ey}Z`;
      return <><path d={d} {...stroke} fill={s.fill ? s.color : 'none'} fillOpacity={0.12} />{label(a![0] + 6, a![1] - 6, `${Math.abs((sweep * 180) / Math.PI).toFixed(1)}°`)}</>;
    }
    case 'avwap': {
      const vw = anchoredVwap(c.bars, s.pts[0]!.t).filter((q) => q.v !== null);
      if (vw.length < 1) return <>{seg('a', a![0], 0, a![0], c.H, { strokeDasharray: '3 4', strokeWidth: 1 })}{label(a![0] + 6, 16, 'VWAP: no volume data for this market')}</>;
      const last = vw[vw.length - 1]!;
      return <><polyline points={vw.map((q) => `${c.xOfT(q.t)},${c.y(q.v!)}`).join(' ')} {...stroke} />
        <circle cx={a![0]} cy={c.y(vw[0]!.v!)} r={3} fill={s.color} />{label(c.xOfT(last.t) + 6, c.y(last.v!) + 4, `VWAP ${fmt(last.v!)}`)}</>;
    }
    case 'frvp': case 'avp': {
      // Volume profile: rows of volume by price over the range (fixed: between the two times; anchored: to the newest bar).
      const t1 = s.pts[0]!.t, t2 = s.kind === 'frvp' ? s.pts[1]!.t : Infinity;
      const vp = volumeProfile(c.bars, t1, t2);
      const xA = s.kind === 'frvp' ? Math.min(a![0], b![0]) : a![0];
      const xB = s.kind === 'frvp' ? Math.max(a![0], b![0]) : c.plotW;
      if (!vp) return <>{seg('a', xA, 0, xA, c.H, { strokeDasharray: '3 4', strokeWidth: 1 })}{label(xA + 6, 16, 'Volume profile: no volume data for this market')}</>;
      const span = Math.max(20, (xB - xA) * 0.35);
      const maxRow = Math.max(...vp.up.map((u, i) => u + vp.down[i]!), 1);
      const rows = vp.up.map((u, i) => {
        const dn = vp.down[i]!, yTop = c.y(vp.lo + (i + 1) * vp.step), yBot = c.y(vp.lo + i * vp.step);
        const h = Math.max(1, Math.abs(yBot - yTop) - 1), yy = Math.min(yTop, yBot) + 0.5;
        const inVa = i >= vp.vaLo && i <= vp.vaHi, wu = (u / maxRow) * span, wd = (dn / maxRow) * span;
        return <g key={i} opacity={inVa ? 0.75 : 0.35}><rect x={xA} y={yy} width={wu} height={h} fill="#089981" /><rect x={xA + wu} y={yy} width={wd} height={h} fill="#F23645" /></g>;
      });
      const yPoc = c.y(vp.lo + (vp.poc + 0.5) * vp.step);
      return <>
        {s.fill ? <rect x={xA} y={c.y(vp.lo + (vp.vaHi + 1) * vp.step)} width={Math.max(1, xB - xA)} height={Math.abs(c.y(vp.lo + vp.vaLo * vp.step) - c.y(vp.lo + (vp.vaHi + 1) * vp.step))} fill={s.color} fillOpacity={0.06} /> : null}
        {rows}{seg('poc', xA, yPoc, xB, yPoc, { stroke: '#F23645', strokeWidth: 1 })}
        {s.kind === 'frvp' ? seg('r', xB, 0, xB, c.H, { strokeDasharray: '3 4', strokeWidth: 1 }) : null}
        {label(xA + 4, yPoc - 4, `POC ${fmt(vp.lo + (vp.poc + 0.5) * vp.step)}`)}
      </>;
    }
    case 'pricerange': case 'daterange': case 'dprange': {
      const r = rangeStats(s.pts[0]!, s.pts[1]!, c.digits, Math.round(c.barsBetween(s.pts[0]!.t, s.pts[1]!.t)));
      const x1 = Math.min(a![0], b![0]), x2 = Math.max(a![0], b![0]), y1 = Math.min(a![1], b![1]), y2 = Math.max(a![1], b![1]);
      const up = s.pts[1]!.p >= s.pts[0]!.p;
      const col = s.kind === 'daterange' ? s.color : up ? s.color : '#F23645';
      const text = s.kind === 'pricerange' ? `${r.diff} (${r.pct})` : s.kind === 'daterange' ? `${r.bars} bars, ${spanText(s.pts[1]!.t - s.pts[0]!.t)}` : `${r.diff} (${r.pct}), ${r.bars} bars, ${spanText(s.pts[1]!.t - s.pts[0]!.t)}`;
      const midX = (x1 + x2) / 2, midY = (y1 + y2) / 2;
      return <>
        <rect x={x1} y={y1} width={Math.max(1, x2 - x1)} height={Math.max(1, y2 - y1)} fill={col} fillOpacity={0.15} stroke="none" />
        {s.kind !== 'daterange' ? <><line x1={midX} x2={midX} y1={a![1]} y2={b![1]} stroke={col} strokeWidth={1} /><path d={arrowHead(midX, a![1], midX, b![1], 7)} stroke={col} fill="none" /></> : null}
        {s.kind !== 'pricerange' ? <><line x1={a![0]} x2={b![0]} y1={midY} y2={midY} stroke={col} strokeWidth={1} /><path d={arrowHead(a![0], midY, b![0], midY, 7)} stroke={col} fill="none" /></> : null}
        <rect x={midX - text.length * 3.5 - 8} y={y2 + 6} width={text.length * 7 + 16} height={20} rx={3} fill={col} />
        <text className="ht-shape__label ht-shape__label--on" x={midX} y={y2 + 20} textAnchor="middle" fill="#fff">{text}</text>
      </>;
    }
  }
}

/** Multi-line text as tspans (React escapes the text). */
function lines(text: string, x: number, size: number): ReactNode {
  return text.split('\n').map((l, i) => <tspan key={i} x={x} dy={i ? size * 1.3 : 0}>{l}</tspan>);
}

/** Where the handles of a selected shape sit (one per point; lines that ignore time or price get theirs mid-screen). */
export function handlesOf(s: Shape, c: ShapeCtx): [number, number][] {
  if (s.kind === 'anchored') return [[(s.at?.x ?? 0.1) * c.plotW, (s.at?.y ?? 0.1) * c.H]];
  if (s.kind === 'hline') return [[c.plotW / 2, c.y(s.pts[0]!.p)]];
  if (s.kind === 'vline') return [[c.xOfT(s.pts[0]!.t), c.H / 2]];
  if (s.kind === 'brush' || s.kind === 'highlighter') { const q = s.pts; return [q[0]!, q[q.length - 1]!].map((p: Pt) => [c.xOfT(p.t), c.y(p.p)]); }
  // Positions, like the reference: entry, target and stop on the left edge, and the width on the right at the entry.
  if ((s.kind === 'long' || s.kind === 'short') && s.pts.length === 3) {
    const [e, tg, st] = s.pts as [Pt, Pt, Pt];
    const x0 = c.xOfT(e.t), x1 = c.xOfT(tg.t);
    return [[x0, c.y(e.p)], [x0, c.y(tg.p)], [x0, c.y(st.p)], [x1, c.y(e.p)]];
  }
  return s.pts.map((q) => [c.xOfT(q.t), c.y(q.p)]);
}

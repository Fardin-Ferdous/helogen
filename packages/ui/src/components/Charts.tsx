'use client';
/**
 * Two small money charts, drawn as plain SVG (no chart library, nothing loaded from outside):
 *  - LineChart: one series over days (e.g. result over time), crosshair + tooltip that snaps to the nearest day.
 *  - BarChart:  one bar per day around a zero line (profit up in --buy, loss down in --sell). Colour is never the
 *               only signal: position above/below zero and the signed number in the tooltip and table say the same.
 * Both: keyboard (focus, then ← →), a "Show as table" view, values as text from the data (React escapes them).
 * Values arrive as strings of minor units, so bigint money never turns into a float before display.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { formatMoney, formatDate } from '../i18n/index.ts';
import { useUI } from './UIProvider.tsx';

export interface ChartPoint { day: string; minor: string; note?: string }
/** What the values are: money in minor units (default), a plain count, or lots in hundredths (1234 = 12.34 lots). */
export type ChartUnit = 'money' | 'count' | 'lots';
interface ChartProps { points: readonly ChartPoint[]; currency: string; title: string; tableLabel: string; dayLabel: string; valueLabel: string; unit?: ChartUnit }

/** One value as text in its unit (exact: bigint in, no float for money). */
function fmtValue(v: bigint, unit: ChartUnit, currency: string, locale: string, pnl: boolean): string {
  if (unit === 'count') return v.toLocaleString(locale);
  if (unit === 'lots') { const a = v < 0n ? -v : v; return `${v < 0n ? '−' : ''}${a / 100n}.${(a % 100n).toString().padStart(2, '0')}`; }
  return formatMoney(v, currency, { locale: locale as never, sign: pnl ? 'always' : 'auto' });
}

const W0 = 720, PAD = { l: 64, r: 16, t: 14, b: 28 };
/** Height for a width: the chart keeps its 3 : 1 shape at every width, so measuring the width never moves the page. */
const hOf = (w: number) => Math.round(w / 3);

/** The real width of the plot box. The chart is laid out in that many units, so its labels stay 11 px on a phone
 *  (a fixed 720-unit drawing shrank them to about 5 px). 720 until measured (server render, no ResizeObserver). */
function useBoxWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [w, setW] = useState(W0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const x = Math.round(entries[0]?.contentRect.width ?? 0);
      if (x > 0) setW(Math.max(240, Math.min(x, 1600)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Short axis label: 12.5K, 1.2M (major units). Exact values are in the tooltip and table. */
function compact(minor: number, currency: string, unit: ChartUnit = 'money'): string {
  const major = unit === 'count' ? minor : minor / (unit === 'money' && currency === 'JPY' ? 1 : 100);
  const a = Math.abs(major);
  const s = a >= 1e9 ? `${+(major / 1e9).toFixed(1)}B` : a >= 1e6 ? `${+(major / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(major / 1e3).toFixed(1)}K` : `${+major.toFixed(a < 10 ? 2 : 0)}`;
  return s.replace('-', '−');
}
export function niceTicks(lo: number, hi: number): number[] {
  if (lo === hi) { lo -= 100; hi += 100; }
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  // From the step at or below the lowest value up to the step at or ABOVE the highest, so no mark leaves the plot.
  const out: number[] = [];
  const top = Math.ceil(hi / step) * step;
  for (let v = Math.floor(lo / step) * step; v <= top + step * 0.001; v += step) out.push(Math.round(v));
  return out;
}

function useScales(points: readonly ChartPoint[], W: number) {
  return useMemo(() => {
    const H = hOf(W);
    const vals = points.map((p) => Number(p.minor));
    const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals));
    const lo = ticks[0]!, hi = ticks[ticks.length - 1]!;
    const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - lo) / (hi - lo || 1));
    const plotW = W - PAD.l - PAD.r;
    return { vals, ticks, y, plotW, H };
  }, [points, W]);
}

function Frame({ W, ticks, y, currency, points, children, onMove, onLeave, onKey, title, desc, unit = 'money' }: {
  unit?: ChartUnit; W: number; ticks: number[]; y: (v: number) => number; currency: string; points: readonly ChartPoint[]; children: ReactNode;
  onMove: (e: PointerEvent<SVGRectElement>) => void; onLeave: () => void; onKey: (e: KeyboardEvent<SVGSVGElement>) => void; title: string; desc: string;
}) {
  const { locale } = useUI();
  const id = useId();
  const n = points.length;
  const xLabels = n ? [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i) : [];
  const plotW = W - PAD.l - PAD.r, H = hOf(W);
  return (
    <svg className="h-chart__svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}t ${id}d`} tabIndex={0} onKeyDown={onKey} onBlur={onLeave}>
      <title id={`${id}t`}>{title}</title>
      <desc id={`${id}d`}>{desc}</desc>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'h-chart__zero' : 'h-chart__grid'} />
          <text x={PAD.l - 8} y={y(t)} className="h-chart__tick" textAnchor="end" dominantBaseline="middle">{compact(t, currency, unit)}</text>
        </g>
      ))}
      {xLabels.map((i) => (
        <text key={i} x={PAD.l + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1))} y={H - 8} className="h-chart__tick" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
          {formatDate(new Date(`${points[i]!.day}T00:00:00Z`), { locale, timeZone: 'UTC' })}
        </text>
      ))}
      {children}
      <rect x={PAD.l} y={0} width={plotW} height={H} fill="transparent" onPointerMove={onMove} onPointerLeave={onLeave} />
    </svg>
  );
}

function Tip({ point, currency, x, pnl, W, unit = 'money' }: { point: ChartPoint; currency: string; x: number; pnl: boolean; W: number; unit?: ChartUnit }) {
  const { locale } = useUI();
  const v = BigInt(point.minor);
  const left = `${Math.min(Math.max((x / W) * 100, 12), 88)}%`;
  return (
    <div className="h-chart__tip" style={{ left }} role="status">
      <strong className={pnl && v !== 0n ? (v > 0n ? 'h-money--up' : 'h-money--down') : undefined}>{fmtValue(v, unit, currency, locale, pnl)}</strong>
      <span>{formatDate(new Date(`${point.day}T00:00:00Z`), { locale, timeZone: 'UTC' })}{point.note ? ` · ${point.note}` : ''}</span>
    </div>
  );
}

function TableView({ points, currency, label, dayLabel, valueLabel, pnl, unit = 'money' }: { points: readonly ChartPoint[]; currency: string; label: string; dayLabel: string; valueLabel: string; pnl: boolean; unit?: ChartUnit }) {
  const { locale } = useUI();
  return (
    <details className="h-chart__table">
      <summary>{label}</summary>
      <div className="h-table-wrap">
        <table className="h-table">
          <thead><tr><th>{dayLabel}</th><th className="num">{valueLabel}</th></tr></thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.day}><td>{formatDate(new Date(`${p.day}T00:00:00Z`), { locale, timeZone: 'UTC' })}</td><td className="num">{fmtValue(BigInt(p.minor), unit, currency, locale, pnl)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function useHover(n: number, xOf: (i: number) => number, W: number) {
  const [i, setI] = useState<number | null>(null);
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement!;
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let k = 1; k < n; k++) if (Math.abs(xOf(k) - px) < Math.abs(xOf(best) - px)) best = k;
    setI(n ? best : null);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!n) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setI((c) => (e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Math.min(n - 1, Math.max(0, (c ?? (e.key === 'ArrowRight' ? -1 : n)) + (e.key === 'ArrowRight' ? 1 : -1)))));
    }
  };
  return { i, onMove, onKey, onLeave: () => setI(null) };
}

export function LineChart({ points, currency, title, tableLabel, dayLabel, valueLabel, unit = 'money' }: ChartProps) {
  const { locale } = useUI();
  const box = useRef<HTMLDivElement>(null);
  const W = useBoxWidth(box);
  const { vals, ticks, y, plotW, H } = useScales(points, W);
  const n = points.length;
  const x = (i: number) => PAD.l + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const h = useHover(n, x, W);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const last = n ? points[n - 1]! : null;
  return (
    <figure className="h-chart">
      <div className="h-chart__plot" ref={box}>
        <Frame unit={unit} W={W} ticks={ticks} y={y} currency={currency} points={points} onMove={h.onMove} onLeave={h.onLeave} onKey={h.onKey} title={title}
          desc={last ? `${title}: ${fmtValue(BigInt(last.minor), unit, currency, locale, true)} (${formatDate(new Date(`${last.day}T00:00:00Z`), { locale, timeZone: 'UTC' })})` : title}>
          <path d={d} className="h-chart__line" />
          {n === 1 ? <circle cx={x(0)} cy={y(vals[0]!)} r={4} className="h-chart__dot" /> : null}
          {h.i !== null ? <><line x1={x(h.i)} x2={x(h.i)} y1={PAD.t} y2={H - PAD.b} className="h-chart__cross" /><circle cx={x(h.i)} cy={y(vals[h.i]!)} r={5} className="h-chart__dot" /></> : null}
        </Frame>
        {h.i !== null ? <Tip point={points[h.i]!} currency={currency} x={x(h.i)} pnl={unit === 'money'} W={W} unit={unit} /> : null}
      </div>
      <TableView points={points} currency={currency} label={tableLabel} dayLabel={dayLabel} valueLabel={valueLabel} pnl={unit === 'money'} unit={unit} />
    </figure>
  );
}

export function BarChart({ points, currency, title, tableLabel, dayLabel, valueLabel, unit = 'money' }: ChartProps) {
  const { locale } = useUI();
  const box = useRef<HTMLDivElement>(null);
  const W = useBoxWidth(box);
  const { vals, ticks, y, plotW, H } = useScales(points, W);
  const n = points.length;
  const slot = plotW / Math.max(n, 1);
  const bw = Math.max(1, slot - 2); // 2px gap between bars
  const x = (i: number) => PAD.l + slot * i + slot / 2;
  const h = useHover(n, x, W);
  const r = Math.min(4, bw / 2);
  const bar = (i: number, v: number) => {
    const x0 = x(i) - bw / 2, y0 = y(0), y1 = y(v);
    if (v === 0) return null;
    const up = v > 0, hgt = Math.abs(y1 - y0), rr = Math.min(r, hgt);
    // Rounded only at the data end; square on the zero line.
    const d = up
      ? `M${x0},${y0}V${y1 + rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + bw - rr}Q${x0 + bw},${y1} ${x0 + bw},${y1 + rr}V${y0}Z`
      : `M${x0},${y0}V${y1 - rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + bw - rr}Q${x0 + bw},${y1} ${x0 + bw},${y1 - rr}V${y0}Z`;
    return <path key={points[i]!.day} d={d} className={`h-chart__bar ${up ? 'h-chart__bar--up' : 'h-chart__bar--down'}${h.i === i ? ' is-hover' : ''}`} />;
  };
  const total = points.reduce((a, p) => a + BigInt(p.minor), 0n);
  return (
    <figure className="h-chart">
      <div className="h-chart__plot" ref={box}>
        <Frame unit={unit} W={W} ticks={ticks} y={y} currency={currency} points={points} onMove={h.onMove} onLeave={h.onLeave} onKey={h.onKey} title={title} desc={`${title}: ${fmtValue(total, unit, currency, locale, true)}`}>
          {vals.map((v, i) => bar(i, v))}
          {h.i !== null ? <line x1={x(h.i)} x2={x(h.i)} y1={PAD.t} y2={H - PAD.b} className="h-chart__cross" /> : null}
        </Frame>
        {h.i !== null ? <Tip point={points[h.i]!} currency={currency} x={x(h.i)} pnl={unit === 'money'} W={W} unit={unit} /> : null}
      </div>
      <TableView points={points} currency={currency} label={tableLabel} dayLabel={dayLabel} valueLabel={valueLabel} pnl={unit === 'money'} unit={unit} />
    </figure>
  );
}

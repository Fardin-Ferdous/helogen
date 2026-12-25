'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { barChart, type ChartPoint } from '@helogen/reports/charts';

// Draws a bar chart (Step 26) as plain SVG with the design tokens. Each day has a native hover tip, and the page keeps
// a table with the same numbers. tone "result": up is profit, down is loss.
// The chart is laid out for the width it really has (measured), so its labels stay 11 px on a phone and the bars
// fill a wide card. Until the width is known it draws at 640 inside the same 200 px tall box: nothing moves.
const H = 200;
export function BarChartView({ points, label, tone = 'plain', integer = false }: { points: ChartPoint[]; label: string; tone?: 'plain' | 'result'; integer?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setWidth(Math.max(260, Math.min(w, 2000)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const chart = useMemo(() => barChart(points, { width, height: H, integer, maxLabels: Math.max(3, Math.floor(width / 90)) }), [points, width, integer]);
  const fill = (neg: boolean) => (tone === 'result' ? (neg ? 'var(--sell)' : 'var(--buy)') : 'var(--accent)');
  return (
    <div ref={box} style={{ blockSize: H }}>
      <svg viewBox={`0 0 ${chart.width} ${chart.height}`} width="100%" height={H} preserveAspectRatio="xMinYMid meet" role="img" aria-label={label} style={{ display: 'block' }}>
        <title>{label}</title>
        {chart.ticks.map((t) => (
          <g key={t.y}>
            <line x1={chart.plot.left} x2={chart.plot.right} y1={t.y} y2={t.y} style={{ stroke: 'var(--chart-grid)' }} strokeWidth={1} />
            <text x={chart.plot.left - 6} y={t.y} dy="0.32em" textAnchor="end" fontSize={11} style={{ fill: 'var(--ink-muted)' }}>{t.text}</text>
          </g>
        ))}
        <line x1={chart.plot.left} x2={chart.plot.right} y1={chart.zeroY} y2={chart.zeroY} style={{ stroke: 'var(--line-strong)' }} strokeWidth={1} />
        {chart.bars.map((b) => (
          <g key={b.label}>
            {b.h > 0 ? <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(2, b.w / 2)} style={{ fill: fill(b.negative) }} /> : null}
            <rect x={b.hitX} y={chart.plot.top} width={b.hitW} height={chart.plot.bottom - chart.plot.top} fill="transparent"><title>{`${b.label}: ${b.text}`}</title></rect>
          </g>
        ))}
        {chart.xLabels.map((l) => <text key={l.x} x={l.x} y={chart.height - 6} textAnchor="middle" fontSize={11} style={{ fill: 'var(--ink-muted)' }}>{l.text}</text>)}
        {chart.empty ? <text x={(chart.plot.left + chart.plot.right) / 2} y={(chart.plot.top + chart.plot.bottom) / 2} textAnchor="middle" fontSize={12} style={{ fill: 'var(--ink-muted)' }}>Nothing in this period</text> : null}
      </svg>
    </div>
  );
}

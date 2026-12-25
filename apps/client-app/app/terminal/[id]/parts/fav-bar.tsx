'use client';
// Favorite drawing tools as a small floating bar over the chart (owner's reference, 2026-12-14): a starred tool shows
// here at once; the grip drags the bar anywhere on the chart and the place is kept in this browser (checked on read).
// The star at the bottom of the drawing rail shows or hides it.
import { useRef, useState } from 'react';
import { useUI } from '@helogen/ui';
import type { ShapeKind } from '@/lib/terminal/shapes';
import type { Tool } from '@/lib/terminal/shapes';
import { Icon } from './icons';
import { TOOL_ICON } from './tool-icons';
import { stLabel } from './chart-drawing-toolbar';

export interface FavBarAt { x: number; y: number }
/** Where the bar sits, as 0–1 of the chart area, so it stays on the chart when the window size changes. */
export const isFavBarAt = (v: unknown): v is FavBarAt => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === 2 && typeof o.x === 'number' && typeof o.y === 'number' && o.x >= 0 && o.x <= 1 && o.y >= 0 && o.y <= 1;
};
export const FAV_BAR_START: FavBarAt = { x: 0.35, y: 0.04 };
const DRAG = <>{[8, 16].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" fill="currentColor" stroke="none" />))}</>;

export function FavBar({ favs, tool, onPick, at, onAt }: {
  favs: readonly ShapeKind[]; tool: Tool; onPick: (k: ShapeKind) => void; at: FavBarAt; onAt: (a: FavBarAt) => void;
}) {
  const { t } = useUI();
  const box = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number; ax: number; ay: number; w: number; h: number } | null>(null);
  const [live, setLive] = useState<FavBarAt | null>(null);
  const pos = live ?? at;
  if (!favs.length) return null;
  const place = (a: FavBarAt) => ({ x: Math.max(0, Math.min(1, a.x)), y: Math.max(0, Math.min(1, a.y)) });
  return (
    <div ref={box} className="tm-favbar" role="toolbar" aria-label={t('tm.fav.bar')}
      style={{ insetInlineStart: `${(pos.x * 100).toFixed(2)}%`, insetBlockStart: `${(pos.y * 100).toFixed(2)}%`, transform: `translate(-${(pos.x * 100).toFixed(2)}%, -${(pos.y * 100).toFixed(2)}%)` }}
      onPointerDown={(e) => e.stopPropagation()}>
      <span className="tm-sb__grip" aria-label={t('tm.sb.drag')} title={t('tm.sb.drag')}
        onPointerDown={(e) => {
          const parent = box.current?.offsetParent as HTMLElement | null;
          if (!parent) return;
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          grip.current = { x: e.clientX, y: e.clientY, ax: pos.x, ay: pos.y, w: parent.clientWidth || 1, h: parent.clientHeight || 1 };
        }}
        onPointerMove={(e) => { const g = grip.current; if (g) setLive(place({ x: g.ax + (e.clientX - g.x) / g.w, y: g.ay + (e.clientY - g.y) / g.h })); }}
        onPointerUp={() => { grip.current = null; if (live) { onAt(live); setLive(null); } }}
        onPointerCancel={() => { grip.current = null; setLive(null); }}><Icon d={DRAG} size={18} /></span>
      {favs.map((k) => (
        <button key={k} type="button" className={`tm-sb__btn tm-favbar__btn${tool === k ? ' is-on' : ''}`} aria-pressed={tool === k} aria-label={t(stLabel(k))} title={t(stLabel(k))} onClick={() => onPick(k)}>
          <Icon thin d={TOOL_ICON[k]} size={22} />
        </button>
      ))}
    </div>
  );
}

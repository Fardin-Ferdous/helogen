// Helogen terminal icons: plain inline SVG line icons (no icon font, no images, no emoji), drawn in currentColor so
// the design tokens colour them.
import type { ReactNode } from 'react';

/** `thin` (chart toolbars, owner 2026-12-14): hairline strokes that stay about 1 px at any size, in the style of
 *  pro charting tools; anchor points are small hollow rings (see `anchor`). */
export function Icon({ d, size = 20, stroke = 1.6, thin = false }: { d: ReactNode; size?: number; stroke?: number; thin?: boolean }) {
  return (
    <svg className={thin ? 'tm-ico tm-ico--thin' : 'tm-ico'} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={thin ? 1.15 : stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d}</svg>
  );
}

/** An anchor point on a tool icon: a hollow ring filled with the button colour, so lines stop at its edge. */
export const anchor = (x: number, y: number, r = 1.9) => <circle cx={x} cy={y} r={r} className="tm-ico__anchor" />;

export const I = {
  chevDown: <path d="M6 9l6 6 6-6" />,
  chevUp: <path d="M6 15l6-6 6 6" />,
  chevLeft: <path d="M15 6l-6 6 6 6" />,
  chevRight: <path d="M9 6l6 6-6 6" />,
  dots: <><circle cx="12" cy="5" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="12" cy="19" r="1.2" /></>,
  deposit: <><circle cx="12" cy="12" r="9" /><path d="M12 7v9M8 12.5l4 4 4-4" /></>,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  bell: <><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  grid: <>{[5, 12, 19].flatMap((x) => [5, 12, 19].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" />))}</>,
  user: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.5 18.5a6.5 6.5 0 0 1 11 0" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  plusCircle: <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v8M8 12h8" /></>,
  menu: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></>,
  alarm: <><circle cx="12" cy="13" r="7" /><path d="M12 10v3.5l2 1.5M5 4L3 6M19 4l2 2" /></>,
  alarmAdd: <><circle cx="11" cy="13" r="6.5" /><path d="M11 9.5V13l2.5 1.5M5 4.5L3 6.5M17 4.5l2 2" /><path d="M19.5 15.5v5M17 18h5" /></>,
  code: <><path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 2.5-2 3 1 .5 2 1.5 2 3v2c0 2 1 3 3 3" /><path d="M16 4c2 0 3 1 3 3v2c0 1.5 1 2.5 2 3-1 .5-2 1.5-2 3v2c0 2-1 3-3 3" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  candles: <><path d="M8.5 3.5v4M8.5 16.5v4M15.5 5.5v3M15.5 15.5v3" /><rect x="6.5" y="7.5" width="4" height="9" rx=".5" /><rect x="13.5" y="8.5" width="4" height="7" rx=".5" /></>,
  bars: <><path d="M8 4v16M5 8h3M8 15h3M16 4v16M13 7h3M16 17h3" /></>,
  line: <path d="M3 17l5-6 4 3 8-9" />,
  fx: <><path d="M12.5 4.5c-1.8 0-2.6 1-2.9 2.8L7.5 19.5" /><path d="M7.5 10h5" /><path d="M13.5 12l5 6.5M18.5 12l-5 6.5" /></>,
  layout: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  replay: <><path d="M5.5 5.5v13" /><path d="M18.5 6.5L12.5 12l6 5.5M13 6.5L7 12l6 5.5" /></>,
  undo: <><path d="M8.5 13.5l-4-4 4-4" /><path d="M4.5 9.5h9.5a5 5 0 0 1 0 10H11" /></>,
  redo: <><path d="M15.5 13.5l4-4-4-4" /><path d="M19.5 9.5H10a5 5 0 0 0 0 10h3" /></>,
  square: <rect x="4" y="4" width="16" height="16" rx="2.5" />,
  panelRight: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M14.5 4v16" /></>,
  camera: <><path d="M3.5 8.5a1 1 0 0 1 1-1h3l1.5-2h6l1.5 2h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" /><circle cx="12" cy="13" r="3.5" /></>,
  full: <path d="M4.5 9V4.5H9M15 4.5h4.5V9M4.5 15v4.5H9M15 19.5h4.5V15" />,
  fullExit: <path d="M9 4.5V9H4.5M15 4.5V9h4.5M9 19.5V15H4.5M15 19.5V15h4.5" />,
  cross: <path d="M12 3.5v7M12 13.5v7M3.5 12h7M13.5 12h7" />,
  trend: <><path d="M6.3 17.7L17.7 6.3" />{anchor(5, 19)}{anchor(19, 5)}</>,
  hlines: <><path d="M3 6h18M3 12h18M3 18h18" /></>,
  fib: <><path d="M3.5 5.5h17M3.5 10h17M3.5 14h17M3.5 18.5h17" />{anchor(6, 5.5)}{anchor(18, 18.5)}</>,
  pattern: <><path d="M3.5 18l4.5-11.5 4 7.5 4-9.5 4.5 13" />{anchor(8, 6.5)}{anchor(16, 4.5)}</>,
  rect: <><rect x="4.5" y="6.5" width="15" height="11" />{anchor(4.5, 6.5)}{anchor(19.5, 17.5)}</>,
  brush: <><path d="M4 20c2.5 0 4-1.5 4-3.5S6.5 13 5 15" /><path d="M8 14.5L19 4l1 1L9.5 16" /></>,
  text: <path d="M5 6V4h14v2M12 4v16M9 20h6" />,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" /><circle cx="9" cy="10" r=".6" /><circle cx="15" cy="10" r=".6" /></>,
  ruler: <><path d="M3.5 16.5l13-13 4 4-13 13z" /><path d="M8 12l2 2M10.5 9.5l1.5 1.5M13 7l2 2M5.5 14.5L7 16" /></>,
  zoomIn: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5.5 5.5M10.5 8v5M8 10.5h5" /></>,
  magnet: <><path d="M5.5 4.5v7.5a6.5 6.5 0 0 0 13 0V4.5h-4V12a2.5 2.5 0 0 1-5 0V4.5z" /><path d="M5.5 8.5h4M14.5 8.5h4" /></>,
  trash: <><path d="M4.5 6.5h15M9.5 6.5v-2h5v2M6.5 6.5l1 13h9l1-13M10.5 10v6M13.5 10v6" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  ban: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
  external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  star: <path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
  edit: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  play: <path d="M7 5l12 7-12 7z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  stepFwd: <><path d="M6 5l9 7-9 7z" /><path d="M18 5v14" /></>,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  logout: <><path d="M15 4h4v16h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></>,
};

/** Market status bars (tabs, footer): three bars, coloured by the state. */
export function StatusBars({ state, label }: { state: 'open' | 'closed' | 'unknown'; label: string }) {
  return (
    <span className={`tm-bars tm-bars--${state}`} role="img" aria-label={label} title={label}>
      <i /><i /><i />
    </span>
  );
}

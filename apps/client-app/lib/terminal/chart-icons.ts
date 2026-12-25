// Icons the "Icons" drawing tool can place on the chart (owner's brief 2026-12-14). Drawn for Helogen as plain SVG path
// data on a 24 × 24 grid, stroked in the drawing's colour. Pure data: the chart and the picker both draw from it.
export const CHART_ICONS = {
  star: 'M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z',
  heart: 'M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z',
  check: 'M4.5 12.5l5 5L19.5 7',
  cross: 'M6 6l12 12M18 6L6 18',
  flag: 'M6 21V3.5M6 4h11l-2.5 4L17 12H6',
  bell: 'M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0',
  bolt: 'M13 2.5L5 13.5h6l-1 8 8-11h-6z',
  fire: 'M12 21a6 6 0 0 1-6-6c0-3.5 3-5.5 3.5-9 2 1.5 3 3 3 5 1-1 1.5-2 1.5-3.5 2 2 4 4.5 4 7.5a6 6 0 0 1-6 6z',
  up: 'M12 20V4M5.5 10.5L12 4l6.5 6.5',
  down: 'M12 4v16M5.5 13.5L12 20l6.5-6.5',
  target: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  warning: 'M12 3.5L2.5 20h19zM12 10v4.5M12 17v.5',
  question: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17v.5',
  dollar: 'M12 2.5v19M16.5 7a4 3 0 0 0-4.5-2.5c-2.5 0-4 1.3-4 3s1.5 2.6 4 3.2 4.5 1.4 4.5 3.3-2 3.5-4.5 3.5A4.5 3.5 0 0 1 7.5 15',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  eye: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  lock: 'M5.5 10.5h13V20h-13zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5',
  pin: 'M12 21v-6M7 15h10l-2-3V5h1V3H8v2h1v7z',
  rocket: 'M12 2.5c3 2 4.5 5.5 4.5 9.5l-2 3h-5l-2-3c0-4 1.5-7.5 4.5-9.5zM9.5 15l-2.5 4 3-1M14.5 15l2.5 4-3-1M12 8.5v.5',
} as const;
export type ChartIcon = keyof typeof CHART_ICONS;
export const CHART_ICON_NAMES = Object.keys(CHART_ICONS) as ChartIcon[];
export const isChartIcon = (v: unknown): v is ChartIcon => typeof v === 'string' && Object.prototype.hasOwnProperty.call(CHART_ICONS, v);

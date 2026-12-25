// The chart workspace kept on the server (owner's brief §8, §9, §12, 2026-12-14): saved layouts (one or more charts
// with symbol, frame, type, indicators and drawings, plus the grid and what the charts share) and the customer's pins
// and favourites. Pure (no React, no DOM, no database): the browser and the server both check data with these.
// Display only: nothing here moves money.
import { isChartStyle, type ChartStyle } from './chart-style';
import { isFrame } from '@helogen/market/frames';
import { isTfPins } from './config';
import { isChartType, type ChartType } from './chart-types';
import { isStudyList, isStudyFavs, type Study, type StudyType } from './studies';
import { isAnyDrawing, isFavTools, SHAPES_PER_SYMBOL, type AnyDrawing, type ShapeKind } from './shapes';
import { isTimeZone, type TimeZone } from './config';

export const LAYOUTS_MAX = 30;
export const LAYOUT_BYTES_MAX = 250_000;
const SYMBOL = /^[A-Z0-9.]{3,16}$/;
const NAME = /^[\p{L}\p{M}\p{N} ./:_()-]{1,40}$/u;
export const isLayoutName = (v: unknown): v is string => typeof v === 'string' && v === v.trim() && NAME.test(v);
export const isLayoutId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

/* ---------------- multi-chart grids ---------------- */
/** Grids by number of charts: id → [columns, rows] of equal cells. */
export const GRIDS = {
  '1': [1, 1], '2v': [2, 1], '2h': [1, 2], '3v': [3, 1], '3h': [1, 3], '4': [2, 2], '6': [3, 2], '8': [4, 2], '9': [3, 3], '12': [4, 3], '16': [4, 4],
} as const satisfies Record<string, readonly [number, number]>;
export type GridId = keyof typeof GRIDS;
export const isGridId = (v: unknown): v is GridId => typeof v === 'string' && Object.hasOwn(GRIDS, v);
export const gridCount = (g: GridId) => GRIDS[g][0] * GRIDS[g][1];
/** What every chart in a grid follows from the chart in focus. */
export interface SyncOpts { symbol: boolean; tf: boolean; crosshair: boolean; time: boolean; drawings: boolean }
export const DEFAULT_SYNC: SyncOpts = { symbol: false, tf: false, crosshair: true, time: false, drawings: false };
const SYNC_KEYS = ['symbol', 'tf', 'crosshair', 'time', 'drawings'] as const;
export function isSync(v: unknown): v is SyncOpts {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === SYNC_KEYS.length && SYNC_KEYS.every((k) => typeof o[k] === 'boolean');
}

/* ---------------- one chart of a layout ---------------- */
export interface ChartState { symbol: string; tf: number; type: ChartType; studies: Study[]; drawings: AnyDrawing[] }
const CHART_KEYS = ['symbol', 'tf', 'type', 'studies', 'drawings'] as const;
export function isChartState(v: unknown): v is ChartState {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === CHART_KEYS.length && CHART_KEYS.every((k) => k in o)
    && typeof o.symbol === 'string' && SYMBOL.test(o.symbol) && isFrame(o.tf) && isChartType(o.type) && isStudyList(o.studies)
    && Array.isArray(o.drawings) && o.drawings.length <= SHAPES_PER_SYMBOL && o.drawings.every(isAnyDrawing);
}

/* ---------------- a saved layout ---------------- */
export interface LayoutData { grid: GridId; sync: SyncOpts; charts: ChartState[] }
export function isLayoutData(v: unknown): v is LayoutData {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 3 || !isGridId(o.grid) || !isSync(o.sync) || !Array.isArray(o.charts)) return false;
  if (o.charts.length !== gridCount(o.grid) || !o.charts.every(isChartState)) return false;
  return JSON.stringify(v).length <= LAYOUT_BYTES_MAX;
}
export interface SavedLayout { id: string; name: string; at: number; data: LayoutData }
export function isSavedLayout(v: unknown): v is SavedLayout {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === 4 && isLayoutId(o.id) && isLayoutName(o.name) && typeof o.at === 'number' && Number.isFinite(o.at) && isLayoutData(o.data);
}
/** Gives a name not used yet (case ignored): "Name", "Name (2)", "Name (3)" … */
export function freeName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((x) => x.toLowerCase()));
  const b = base.replace(/[^\p{L}\p{M}\p{N} ./:_()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 34) || 'Layout';
  if (!used.has(b.toLowerCase())) return b;
  for (let i = 2; i < 1000; i++) { const n = `${b} (${i})`; if (!used.has(n.toLowerCase())) return n; }
  return `${b.slice(0, 28)} ${Date.now() % 100_000}`;
}

/* ---------------- pins and favourites ---------------- */
export interface ChartPrefs { tfPins: number[]; favTools: ShapeKind[]; studyFavs: StudyType[]; tz: TimeZone; breaks: boolean; style?: ChartStyle }
const PREF_KEYS = ['tfPins', 'favTools', 'studyFavs', 'tz', 'breaks'] as const;
export function isChartPrefs(v: unknown): v is ChartPrefs {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const extra = 'style' in o ? 1 : 0; // chart look (step C5); rows saved before it have none
  return Object.keys(o).length === PREF_KEYS.length + extra && PREF_KEYS.every((k) => k in o) && (!extra || isChartStyle(o.style))
    && isTfPins(o.tfPins) && isFavTools(o.favTools) && isStudyFavs(o.studyFavs) && isTimeZone(o.tz) && typeof o.breaks === 'boolean';
}

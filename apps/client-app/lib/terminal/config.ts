// Helogen terminal configuration: timeframes, chart types, workspace layouts, chart settings, saved charts and price
// alerts. Pure (no React, no DOM). Everything here is a screen preference kept in this browser; nothing here moves
// money or reaches the server. Whatever comes back from storage is checked again before use.
import { isIndicatorList, type IndicatorId } from '../indicators';
import { isStudyList, type Study } from './studies';
import { FRAMES, isFrame, frameStart, nextFrameStart } from '@helogen/market/frames';
import { isAnyDrawing, SHAPES_PER_SYMBOL, type AnyDrawing } from './shapes';

/* ---------------- timeframes (minutes; months as 43,200 × k, see @helogen/market/frames) ---------------- */
/** Pinned to the toolbar until the customer pins others, like the reference: 1m 5m 15m. */
export const TF_MAIN = [1, 5, 15] as const;
/** Every frame, grouped (Minutes 1–45, Hours 1–12, Days 1–3, Weeks 1–2, Months 1–12). */
export const TFS: readonly number[] = FRAMES;
export const isTf = isFrame;
export const TF_PINS_MAX = 8;
/** A saved list of pinned frames: known frames only, no repeats, at most TF_PINS_MAX. */
export const isTfPins = (v: unknown): v is number[] => Array.isArray(v) && v.length <= TF_PINS_MAX && v.every(isFrame) && new Set(v).size === v.length;
/** Milliseconds until the bar of frame `tf` that holds `now` closes (UTC-aligned, weeks from Monday, calendar months). */
export function barLeftMs(tf: number, now: number): number {
  return nextFrameStart(tf, frameStart(tf, now)) - now;
}
/** "00:42", "12:05" or "3:04:10" for the price label's countdown. */
export function countdownText(leftMs: number): string {
  const s = Math.max(0, Math.ceil(leftMs / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/* ---------------- chart types ---------------- */
import { isChartType, type ChartType } from './chart-types';
export { CHART_TYPES, isChartType, type ChartType } from './chart-types';

/* ---------------- workspace layouts (the four-squares button) ---------------- */
export const LAYOUTS = ['full', 'chart', 'chart_positions'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const isLayout = (v: unknown): v is Layout => (LAYOUTS as readonly unknown[]).includes(v);
/** Which regions a layout shows. */
export function layoutShows(l: Layout): { panel: boolean; positions: boolean } {
  return l === 'full' ? { panel: true, positions: true } : l === 'chart' ? { panel: false, positions: false } : { panel: false, positions: true };
}

/* ---------------- chart settings (sidebar Settings + chart "More settings…") ---------------- */
export const IMPACTS = ['high', 'medium', 'low', 'lowest'] as const;
export type Impact = (typeof IMPACTS)[number];
export interface ChartSettings {
  grid: boolean; askLine: boolean; sessions: boolean; countdown: boolean; volume: boolean; events: boolean; utc: boolean;
  /** Show on chart (sidebar Settings, owner's screenshot): analyst signals, high-margin periods, alert / position / order lines. */
  signals: boolean; hmr: boolean; alerts: boolean; positions: boolean; orders: boolean; align: 'left' | 'right';
  impacts: Record<Impact, boolean>;
}
export const DEFAULT_SETTINGS: ChartSettings = {
  grid: true, askLine: false, sessions: true, countdown: true, volume: false, events: true, utc: false,
  signals: false, hmr: true, alerts: true, positions: true, orders: true, align: 'right', impacts: { high: true, medium: false, low: false, lowest: false },
};
const BOOL_KEYS = ['grid', 'askLine', 'sessions', 'countdown', 'volume', 'events', 'utc', 'signals', 'hmr', 'alerts', 'positions', 'orders'] as const;
export function isSettings(v: unknown): v is ChartSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== BOOL_KEYS.length + 2) return false;
  if (!BOOL_KEYS.every((k) => typeof o[k] === 'boolean')) return false;
  if (o.align !== 'left' && o.align !== 'right') return false;
  const im = o.impacts as Record<string, unknown> | null;
  return !!im && typeof im === 'object' && !Array.isArray(im) && Object.keys(im).length === IMPACTS.length && IMPACTS.every((k) => typeof im[k] === 'boolean');
}

/* ---------------- time scale (time-axis menu) ---------------- */
/** Time zones the time scale can show ('local' = this device's own). */
export const TIME_ZONES = ['local', 'UTC', 'America/New_York', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Berlin', 'Europe/Moscow',
  'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Australia/Sydney'] as const;
export type TimeZone = (typeof TIME_ZONES)[number];
export const isTimeZone = (v: unknown): v is TimeZone => (TIME_ZONES as readonly unknown[]).includes(v);

/** Which pending order a price on the chart makes (chart right-click menu): above the bid a sell is a limit, below it a
 *  stop; below the ask a buy is a limit, above it a stop. Null when the quote or the price is not a usable number. */
export function pendingKindsAt(price: number, bid: number, ask: number): { sell: 'limit' | 'stop'; buy: 'limit' | 'stop' } | null {
  if (![price, bid, ask].every((n) => Number.isFinite(n) && n > 0)) return null;
  return { sell: price >= bid ? 'limit' : 'stop', buy: price <= ask ? 'limit' : 'stop' };
}

/* ---------------- price scale (chart corner menu) ---------------- */
export const SCALE_MODES = ['regular', 'percent', 'indexed', 'log'] as const;
const SCALE_BOOLS = ['auto', 'lockRatio', 'priceOnly', 'invert', 'left', 'lastLabel', 'lastLine', 'countdown', 'plus'] as const;
export function isScale(v: unknown): v is { auto: boolean; lockRatio: boolean; priceOnly: boolean; invert: boolean; mode: (typeof SCALE_MODES)[number]; left: boolean; lastLabel: boolean; lastLine: boolean; countdown: boolean; plus: boolean } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === SCALE_BOOLS.length + 1 && SCALE_BOOLS.every((k) => typeof o[k] === 'boolean') && (SCALE_MODES as readonly unknown[]).includes(o.mode);
}

/* ---------------- saved charts (Save) ---------------- */
export interface SavedChart { id: string; name: string; symbol: string; tf: number; type: ChartType; indicators: IndicatorId[]; studies?: Study[]; drawings: AnyDrawing[]; at: number }
export const SAVED_MAX = 10;
const SYMBOL = /^[A-Z0-9.]{3,16}$/;
const NAME = /^[\p{L}\p{N} ./:_-]{1,40}$/u;
export function isSaved(v: unknown): v is SavedChart {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && /^[a-z0-9]{6,32}$/.test(o.id) && typeof o.name === 'string' && NAME.test(o.name)
    && typeof o.symbol === 'string' && SYMBOL.test(o.symbol) && isTf(o.tf) && isChartType(o.type) && isIndicatorList(o.indicators)
    && (o.studies === undefined || isStudyList(o.studies))
    && Array.isArray(o.drawings) && o.drawings.length <= SHAPES_PER_SYMBOL && o.drawings.every(isAnyDrawing) && typeof o.at === 'number' && Number.isFinite(o.at);
}
export const isSavedList = (v: unknown): v is SavedChart[] => Array.isArray(v) && v.length <= SAVED_MAX && v.every(isSaved);
/** "EURUSD 15m · 13 Dec 18:42" */
export function savedName(symbol: string, tfText: string, at: number, locale: string): string {
  const when = new Date(at).toLocaleString(locale === 'bn' ? 'en-GB' : locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${symbol} ${tfText} · ${when}`.replace(/[^\p{L}\p{N} ./:_-]/gu, '').slice(0, 40);
}

/* ---------------- price alerts (clock) ---------------- */
export interface PriceAlert { id: string; symbol: string; price: number; dir: 'above' | 'below'; at: number; hit: number | null }
export const ALERTS_MAX = 30;
export function isAlert(v: unknown): v is PriceAlert {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && /^[a-z0-9]{6,32}$/.test(o.id) && typeof o.symbol === 'string' && SYMBOL.test(o.symbol)
    && typeof o.price === 'number' && Number.isFinite(o.price) && o.price > 0 && (o.dir === 'above' || o.dir === 'below')
    && typeof o.at === 'number' && (o.hit === null || typeof o.hit === 'number');
}
export const isAlertList = (v: unknown): v is PriceAlert[] => Array.isArray(v) && v.length <= ALERTS_MAX && v.every(isAlert);
/** An alert set at `price` fires when the bid reaches it from the side it started on. */
export const alertDir = (price: number, bid: number): 'above' | 'below' => (price >= bid ? 'above' : 'below');
/** The alerts that the new bid has just reached (not fired before). */
export function crossed(alerts: readonly PriceAlert[], symbol: string, bid: number): PriceAlert[] {
  return alerts.filter((a) => a.hit === null && a.symbol === symbol && (a.dir === 'above' ? bid >= a.price : bid <= a.price));
}

/** Short random id for local preferences (not a secret). */
export function localId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

/* ---------------- bottom panel columns (⋮ Columns menu) ---------------- */
export const COLUMN_IDS = ['type', 'volume', 'openPrice', 'closePrice', 'tp', 'sl', 'ticket', 'openTime', 'closeTime', 'margin'] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];
export interface ColumnPref { id: ColumnId; on: boolean }
export const DEFAULT_COLUMNS: ColumnPref[] = COLUMN_IDS.map((id) => ({ id, on: id !== 'margin' && id !== 'closeTime' }));
/** Every column exactly once, each with a boolean. */
export function isColumns(v: unknown): v is ColumnPref[] {
  if (!Array.isArray(v) || v.length !== COLUMN_IDS.length) return false;
  const seen = new Set<string>();
  for (const x of v) {
    if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).length !== 2) return false;
    const o = x as Record<string, unknown>;
    if (typeof o.id !== 'string' || !(COLUMN_IDS as readonly string[]).includes(o.id) || seen.has(o.id) || typeof o.on !== 'boolean') return false;
    seen.add(o.id);
  }
  return true;
}
/** Drag `from` onto `to`: it takes `to`'s place. */
export function moveColumn(list: readonly ColumnPref[], from: ColumnId, to: ColumnId): ColumnPref[] {
  if (from === to) return [...list];
  const item = list.find((c) => c.id === from);
  if (!item) return [...list];
  const rest = list.filter((c) => c.id !== from);
  const at = rest.findIndex((c) => c.id === to);
  rest.splice(at < 0 ? rest.length : at + (list.findIndex((c) => c.id === from) < list.findIndex((c) => c.id === to) ? 1 : 0), 0, item);
  return rest;
}
/** Keyboard: one step up (-1) or down (+1). */
export function shiftColumn(list: readonly ColumnPref[], id: ColumnId, dir: -1 | 1): ColumnPref[] {
  const i = list.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

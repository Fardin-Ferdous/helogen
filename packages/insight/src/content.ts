/**
 * Calendar events, analyst views and news: the shapes the screens use, and the parsers that turn a
 * provider's answer (unknown JSON) into them. Every field goes through sanitize.ts; an item with a
 * missing or bad required field is dropped and counted as "rejected".
 */
import { createHash } from 'node:crypto';
import { INSTRUMENTS } from '@helogen/accounts';
import { cleanText, cleanUrl, cleanFigure, cleanLevel, cleanTime, cleanId, oneOf, listOf, field } from './sanitize.ts';

export const IMPORTANCE = ['low', 'medium', 'high'] as const;
export type Importance = (typeof IMPORTANCE)[number];
export const DIRECTIONS = ['buy', 'sell', 'neutral'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const HORIZONS = ['intraday', 'short', 'medium'] as const;
export type Horizon = (typeof HORIZONS)[number];

/** Instruments we offer; views and news tags for anything else are dropped. */
export const SYMBOLS: readonly string[] = INSTRUMENTS.map((i) => i.symbol);

export interface CalendarEvent {
  id: string; time: string; country: string; currency: string; title: string; importance: Importance;
  actual: string | null; forecast: string | null; previous: string | null;
}
export interface AnalystView {
  id: string; symbol: string; direction: Direction; horizon: Horizon; title: string; summary: string;
  entry: string | null; targets: string[]; stop: string | null; support: string[]; resistance: string[]; publishedAt: string;
}
export interface NewsItem { id: string; title: string; summary: string | null; source: string; url: string | null; publishedAt: string; symbols: string[] }

export interface Parsed<T> { items: T[]; rejected: number }

export const LIMITS = {
  calendarItems: 600, viewItems: 120, newsItems: 200,
  title: 140, summary: 600, source: 60,
  /** Calendar: events from 14 days back to 45 days ahead. News and views: 30 days back. */
  calendarWindowDays: 45, newsWindowDays: 30,
} as const;

const derivedId = (...parts: (string | null)[]) => createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 24);
const IMPORTANCE_NUM: Record<string, Importance> = { '1': 'low', '2': 'medium', '3': 'high' };

function parseList<T>(raw: unknown, max: number, one: (x: unknown) => T | null, idOf: (x: T) => string): Parsed<T> | null {
  const list = listOf(raw, max);
  if (!list) return null;
  const seen = new Set<string>();
  const items: T[] = [];
  let rejected = 0;
  for (const x of list) {
    const item = one(x);
    if (!item || seen.has(idOf(item))) { rejected++; continue; }
    seen.add(idOf(item));
    items.push(item);
  }
  return { items, rejected };
}

export function parseCalendar(raw: unknown, now: number): Parsed<CalendarEvent> | null {
  return parseList(raw, LIMITS.calendarItems, (x) => {
    const time = cleanTime(field(x, 'time'), now, LIMITS.calendarWindowDays);
    const title = cleanText(field(x, 'title'), LIMITS.title);
    const country = typeof field(x, 'country') === 'string' ? String(field(x, 'country')).trim().toUpperCase() : '';
    const currency = typeof field(x, 'currency') === 'string' ? String(field(x, 'currency')).trim().toUpperCase() : '';
    const imp = field(x, 'importance');
    const importance = oneOf(imp, IMPORTANCE) ?? (typeof imp === 'number' || typeof imp === 'string' ? IMPORTANCE_NUM[String(imp)] ?? null : null);
    if (!time || !title || !/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency) || !importance) return null;
    return {
      id: cleanId(field(x, 'id')) ?? derivedId(time, country, title), time, country, currency, title, importance,
      actual: cleanFigure(field(x, 'actual')), forecast: cleanFigure(field(x, 'forecast')), previous: cleanFigure(field(x, 'previous')),
    };
  }, (e) => e.id);
}

const levels = (v: unknown, max = 3) => (Array.isArray(v) ? v.slice(0, max).map(cleanLevel).filter((s): s is string => s !== null) : []);

export function parseViews(raw: unknown, now: number): Parsed<AnalystView> | null {
  return parseList(raw, LIMITS.viewItems, (x) => {
    const sym = typeof field(x, 'symbol') === 'string' ? String(field(x, 'symbol')).trim().toUpperCase() : '';
    const direction = oneOf(field(x, 'direction'), DIRECTIONS);
    const horizon = oneOf(field(x, 'horizon'), HORIZONS) ?? 'intraday';
    const title = cleanText(field(x, 'title'), LIMITS.title);
    const summary = cleanText(field(x, 'summary'), LIMITS.summary);
    const publishedAt = cleanTime(field(x, 'publishedAt'), now, LIMITS.newsWindowDays);
    if (!SYMBOLS.includes(sym) || !direction || !title || !summary || !publishedAt) return null;
    return {
      id: cleanId(field(x, 'id')) ?? derivedId(sym, publishedAt, title), symbol: sym, direction, horizon, title, summary,
      entry: cleanLevel(field(x, 'entry')), targets: levels(field(x, 'targets')), stop: cleanLevel(field(x, 'stop')),
      support: levels(field(x, 'support')), resistance: levels(field(x, 'resistance')), publishedAt,
    };
  }, (v) => v.id);
}

export function parseNews(raw: unknown, now: number, linkHosts: readonly string[]): Parsed<NewsItem> | null {
  return parseList(raw, LIMITS.newsItems, (x) => {
    const title = cleanText(field(x, 'title'), LIMITS.title);
    const source = cleanText(field(x, 'source'), LIMITS.source);
    const publishedAt = cleanTime(field(x, 'publishedAt'), now, LIMITS.newsWindowDays);
    if (!title || !source || !publishedAt) return null;
    const tags = field(x, 'symbols');
    return {
      id: cleanId(field(x, 'id')) ?? derivedId(publishedAt, title), title, summary: cleanText(field(x, 'summary'), LIMITS.summary), source,
      url: cleanUrl(field(x, 'url'), linkHosts), publishedAt,
      symbols: Array.isArray(tags) ? [...new Set(tags.slice(0, 10).filter((s): s is string => typeof s === 'string').map((s) => s.trim().toUpperCase()).filter((s) => SYMBOLS.includes(s)))] : [],
    };
  }, (n) => n.id);
}

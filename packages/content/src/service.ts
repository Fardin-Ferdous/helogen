/**
 * Customer-facing content, editable in the Admin CMS.
 *
 * What can be edited: every text of the customer site (both languages) and every help-centre article, including
 * the brand names ({company}, {site}, {admin}). Only changed texts are stored; the rest are the shipped texts.
 *
 * Rules that keep an edit from breaking the site or hurting customers:
 *  - only known keys, only 'en' / 'bn', 1–2000 characters (help article bodies 4000);
 *  - a text must keep the placeholders its original has (e.g. {count}), and may only add brand placeholders;
 *  - no HTML angle brackets, no invisible / direction-changing characters, no control characters (new lines only in
 *    help article bodies) — the site shows everything as plain text anyway, this keeps texts honest to read;
 *  - every change and reset is written to an append-only history with the staff member, in the same database call.
 * Live: the site re-reads the changed texts at most every `ttlMs` (3 s), so edits show within seconds, no restart.
 */
import { en, bn, BRAND_PLACEHOLDERS, type ContentOverrides, type Locale } from '@helogen/ui';
import { kbDefaults } from '@helogen/support';

export type Query = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
export const CONTENT_LOCALES = ['en', 'bn'] as const satisfies readonly Locale[];

export const CONTENT_MESSAGES = {
  key: 'This text does not exist.',
  locale: 'Choose English or Bangla.',
  empty: 'The text cannot be empty.',
  long: 'The text is too long.',
  chars: 'Remove angle brackets (< >) and hidden characters.',
  lines: 'Only help-article bodies can have several lines.',
  placeholders: 'Keep the placeholders of the original text exactly: {list}.',
  unknownPlaceholder: 'Unknown placeholder {name}. Allowed: {list}.',
  same: 'Nothing changed.',
} as const;

const SHIPPED: Record<Locale, Record<string, string>> = {
  en: { ...(en as Record<string, string>), ...kbDefaults('en') },
  bn: { ...(bn as Record<string, string>), ...kbDefaults('bn') },
};
/** Sections shown in the editor (the part of the key before the first dot). */
export function sectionOf(key: string) { return key.startsWith('kb.') ? 'help' : key.split('.')[0]!; }
const BIDI_CTRL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

export interface ContentRow { locale: Locale; key: string; value: string; updatedBy: string; updatedAt: Date }
export interface HistoryRow { id: string; locale: Locale; key: string; oldValue: string | null; newValue: string | null; staffId: string; at: Date }

export class ContentService {
  private cache: { at: number; data: ContentOverrides } | null = null;
  private loading: Promise<ContentOverrides> | null = null;
  constructor(private readonly cfg: { query: Query; ttlMs?: number; now?: () => number }) {}
  private get now() { return this.cfg.now?.() ?? Date.now(); }

  /** Shipped text of a key (null = no such key). */
  shipped(locale: Locale, key: string): string | null { return Object.hasOwn(SHIPPED[locale], key) ? SHIPPED[locale][key]! : null; }
  keys(): string[] { return Object.keys(SHIPPED.en); }

  /** The changed texts, as the site needs them. Cached for ttlMs; one database read at a time. */
  async overrides(): Promise<ContentOverrides> {
    if (this.cache && this.now - this.cache.at < (this.cfg.ttlMs ?? 3_000)) return this.cache.data;
    this.loading ??= (async () => {
      try {
        const rows = await this.cfg.query(`SELECT locale, key, value FROM site_content`, []);
        const data: ContentOverrides = { en: {}, bn: {} };
        for (const r of rows) {
          const l = String(r.locale) as Locale, k = String(r.key);
          if (this.shipped(l, k) !== null) data[l]![k] = String(r.value); // texts of removed keys are ignored
        }
        this.cache = { at: this.now, data };
        return data;
      } finally { this.loading = null; }
    })();
    return this.loading;
  }
  /** Forget the cache (after an edit in this process). */
  refresh() { this.cache = null; }

  /** Checks an edit. Returns the cleaned text or an error message (English; the CMS shows it as is). */
  check(locale: unknown, key: unknown, value: unknown): { ok: true; locale: Locale; key: string; value: string } | { ok: false; message: string } {
    if (locale !== 'en' && locale !== 'bn') return { ok: false, message: CONTENT_MESSAGES.locale };
    if (typeof key !== 'string' || this.shipped(locale, key) === null) return { ok: false, message: CONTENT_MESSAGES.key };
    const v = typeof value === 'string' ? value.normalize('NFC').replace(/\r\n?/g, '\n').trim() : '';
    if (!v) return { ok: false, message: CONTENT_MESSAGES.empty };
    const isBody = /^kb\.[a-z0-9-]+\.body$/.test(key);
    if (v.length > (isBody ? 4000 : 2000)) return { ok: false, message: CONTENT_MESSAGES.long };
    if (/[<>]/.test(v) || BIDI_CTRL.test(v)) return { ok: false, message: CONTENT_MESSAGES.chars };
    if (!isBody && v.includes('\n')) return { ok: false, message: CONTENT_MESSAGES.lines };
    const original = this.shipped('en', key)!;
    const need = [...new Set(placeholders(original).filter((p) => !Object.hasOwn(BRAND_PLACEHOLDERS, p)))].sort();
    const allowed = new Set([...need, ...Object.keys(BRAND_PLACEHOLDERS)]);
    for (const p of placeholders(v)) if (!allowed.has(p)) return { ok: false, message: CONTENT_MESSAGES.unknownPlaceholder.replace('{name}', `{${p}}`).replace('{list}', [...allowed].map((x) => `{${x}}`).join(' ')) };
    const have = [...new Set(placeholders(v).filter((p) => !Object.hasOwn(BRAND_PLACEHOLDERS, p)))].sort();
    if (have.join() !== need.join()) return { ok: false, message: CONTENT_MESSAGES.placeholders.replace('{list}', need.map((x) => `{${x}}`).join(' ') || '—') };
    return { ok: true, locale, key, value: v };
  }

  /** Save a text (or put back the shipped one when it equals it). Change + history in one statement. */
  async set(staffId: string, locale: unknown, key: unknown, value: unknown): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }> {
    const c = this.check(locale, key, value);
    if (!c.ok) return c;
    if (c.value === this.shipped(c.locale, c.key)) return this.reset(staffId, c.locale, c.key);
    const rows = await this.cfg.query(`SELECT content_set($1, $2, $3, $4::uuid) AS changed`, [c.locale, c.key, c.value, staffId]);
    this.refresh();
    return { ok: true, changed: rows[0]?.changed === true || rows[0]?.changed === 't' };
  }

  /** Back to the shipped text. */
  async reset(staffId: string, locale: unknown, key: unknown): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }> {
    if (locale !== 'en' && locale !== 'bn') return { ok: false, message: CONTENT_MESSAGES.locale };
    if (typeof key !== 'string' || this.shipped(locale, key) === null) return { ok: false, message: CONTENT_MESSAGES.key };
    const rows = await this.cfg.query(`SELECT content_reset($1, $2, $3::uuid) AS changed`, [locale, key, staffId]);
    this.refresh();
    return { ok: true, changed: rows[0]?.changed === true || rows[0]?.changed === 't' };
  }

  async row(locale: Locale, key: string): Promise<ContentRow | null> {
    const r = (await this.cfg.query(`SELECT locale, key, value, updated_by, updated_at FROM site_content WHERE locale = $1 AND key = $2`, [locale, key]))[0];
    return r ? { locale: String(r.locale) as Locale, key: String(r.key), value: String(r.value), updatedBy: String(r.updated_by), updatedAt: new Date(String(r.updated_at)) } : null;
  }

  async history(key: string, limit = 30): Promise<HistoryRow[]> {
    const rows = await this.cfg.query(`SELECT id, locale, key, old_value, new_value, staff_id, at FROM site_content_history WHERE key = $1 ORDER BY id DESC LIMIT $2`, [key, Math.min(Math.max(limit, 1), 200)]);
    return rows.map((r) => ({ id: String(r.id), locale: String(r.locale) as Locale, key: String(r.key), oldValue: r.old_value == null ? null : String(r.old_value),
      newValue: r.new_value == null ? null : String(r.new_value), staffId: String(r.staff_id), at: new Date(String(r.at)) }));
  }

  /** Editor list: every key of a section (or matching a search), with shipped and current texts in both languages. */
  async list(opts: { section?: string; q?: string; changedOnly?: boolean }) {
    const o = await this.overridesFresh();
    const q = (opts.q ?? '').normalize('NFC').toLowerCase().trim().slice(0, 80);
    return this.keys()
      .filter((k) => !opts.section || sectionOf(k) === opts.section)
      .map((k) => ({ key: k, section: sectionOf(k),
        en: { shipped: SHIPPED.en[k]!, current: o.en?.[k] ?? null }, bn: { shipped: SHIPPED.bn[k] ?? '', current: o.bn?.[k] ?? null } }))
      .filter((x) => !opts.changedOnly || x.en.current !== null || x.bn.current !== null)
      .filter((x) => !q || [x.key, x.en.shipped, x.bn.shipped, x.en.current ?? '', x.bn.current ?? ''].some((s) => s.toLowerCase().includes(q)));
  }
  sections(): { name: string; count: number }[] {
    const m = new Map<string, number>();
    for (const k of this.keys()) m.set(sectionOf(k), (m.get(sectionOf(k)) ?? 0) + 1);
    return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => (a.name === 'brand' ? -1 : b.name === 'brand' ? 1 : a.name.localeCompare(b.name)));
  }
  private async overridesFresh() { this.refresh(); return this.overrides(); }
}

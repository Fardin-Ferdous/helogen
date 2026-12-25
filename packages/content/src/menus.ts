/**
 * Menus, platform settings and announcements managed in the staff panel.
 *
 * Menus: staff may hide, reorder and (staff panel only) rename the menu entries that already exist, and hide an entry
 * from chosen staff roles. They can never add an entry, point one at another address, or show a staff page to a
 * role whose permission does not already allow it: the menu is filtered by permission first, and the settings here
 * can only take entries away. Every page still checks the person's permission itself.
 * Texts: plain text only (no angle brackets, no hidden or direction-changing characters); links: this site's own
 * pages only.
 */
const BAD_CHARS = /[<>\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
export function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!v || v.length > max || BAD_CHARS.test(v)) return null;
  return v;
}
/** This site's own page, like /support or /support/help/verify-identity. Never another site. */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return /^\/(?:[a-z0-9][a-z0-9_-]{0,40}(?:\/[a-z0-9][a-z0-9_-]{0,60}){0,3})?$/.test(v) ? v : null;
}

/* ------------------------------- Menus ------------------------------- */
export interface NavItemSetting { order?: number; hidden?: boolean; label?: string; hideFor?: string[] }
export interface NavConfig { groups: Record<string, { order?: number; hidden?: boolean }>; items: Record<string, NavItemSetting> }
export const EMPTY_NAV: NavConfig = { groups: {}, items: {} };
export interface NavCatalog {
  groups: readonly string[];
  items: readonly string[];
  /** Entries that can never be hidden (e.g. the home page). */
  locked: readonly string[];
  /** Staff panel only: entries may be renamed and hidden from these roles. */
  roles?: readonly string[];
  labels?: boolean;
}
type Check<T> = { ok: true; config: T } | { ok: false; errors: Record<string, string> };
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const order = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 999 ? (v as number) : null);

export function checkNav(raw: unknown, cat: NavCatalog): Check<NavConfig> {
  if (!obj(raw) || !obj(raw.groups ?? {}) || !obj(raw.items ?? {})) return { ok: false, errors: { form: 'The menu is not in the expected form.' } };
  const errors: Record<string, string> = Object.create(null);
  const groups: NavConfig["groups"] = Object.create(null), items: NavConfig["items"] = Object.create(null);
  for (const [id, s] of Object.entries((raw.groups ?? {}) as Record<string, unknown>)) {
    if (!cat.groups.includes(id) || !obj(s)) { errors[id] = 'This menu group does not exist.'; continue; }
    const g: { order?: number; hidden?: boolean } = {};
    if (s.order !== undefined) { const o = order(s.order); if (o === null) { errors[id] = 'Order is a number from 0 to 999.'; continue; } g.order = o; }
    if (s.hidden === true) g.hidden = true;
    if (Object.keys(g).length) groups[id] = g;
  }
  for (const [id, s] of Object.entries((raw.items ?? {}) as Record<string, unknown>)) {
    if (!cat.items.includes(id) || !obj(s)) { errors[id] = 'This menu entry does not exist.'; continue; }
    const it: NavItemSetting = {};
    if (s.order !== undefined) { const o = order(s.order); if (o === null) { errors[id] = 'Order is a number from 0 to 999.'; continue; } it.order = o; }
    if (s.hidden === true) { if (cat.locked.includes(id)) { errors[id] = 'This entry is always shown.'; continue; } it.hidden = true; }
    if (s.label !== undefined && s.label !== '') {
      if (!cat.labels) { errors[id] = 'Rename this entry in Website content.'; continue; }
      const l = cleanText(s.label, 40);
      if (!l) { errors[id] = 'Names are 1-40 characters, plain text.'; continue; }
      it.label = l;
    }
    if (s.hideFor !== undefined) {
      if (!cat.roles || !Array.isArray(s.hideFor) || s.hideFor.some((r) => !cat.roles!.includes(String(r)))) { errors[id] = 'Unknown role.'; continue; }
      const roles = [...new Set(s.hideFor.map(String))].sort();
      if (roles.length && cat.locked.includes(id)) { errors[id] = 'This entry is always shown.'; continue; }
      if (roles.length) it.hideFor = roles;
    }
    if (Object.keys(it).length) items[id] = it;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, config: { groups, items } };
}

/**
 * The menu as configured: hidden entries and groups removed, both sorted by their order (entries without one keep
 * the shipped order after the ordered ones), labels replaced where allowed. Never adds anything.
 */
export function applyNav<I extends { id: string; label?: string }, G extends { id: string; items: readonly I[] }>(groups: readonly G[], cfg: NavConfig | null | undefined, opts: { roles?: readonly string[]; labels?: boolean } = {}): G[] {
  if (!cfg) return groups.map((g) => ({ ...g, items: [...g.items] }));
  const sortBy = <T extends { id: string }>(list: readonly T[], o: (id: string) => number | undefined) =>
    list.map((x, i) => ({ x, i, k: o(x.id) })).sort((a, b) => (a.k ?? 1000 + a.i) - (b.k ?? 1000 + b.i)).map((e) => e.x);
  const visible = (id: string) => {
    const s = cfg.items[id];
    if (!s) return true;
    if (s.hidden) return false;
    return !(opts.roles?.length && s.hideFor?.length && opts.roles.every((r) => s.hideFor!.includes(r)));
  };
  return sortBy(groups.filter((g) => !cfg.groups[g.id]?.hidden), (id) => cfg.groups[id]?.order)
    .map((g) => ({ ...g, items: sortBy(g.items.filter((i) => visible(i.id)), (id) => cfg.items[id]?.order)
      .map((i) => (opts.labels && cfg.items[i.id]?.label ? { ...i, label: cfg.items[i.id]!.label } : i)) }))
    .filter((g) => g.items.length);
}

/* --------------------------- Platform settings --------------------------- */
export const HOME_SECTIONS = [
  { id: 'features', label: 'Features' }, { id: 'how', label: 'How it works' }, { id: 'app', label: 'The app' },
  { id: 'safety', label: 'Safety' }, { id: 'end', label: 'Closing call to action' },
] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number]['id'];
export interface PlatformSettings {
  contact: { email?: string; phone?: string; address?: string; hours?: string };
  home: { order: HomeSection[]; hidden: HomeSection[] };
}
export const EMPTY_SETTINGS: PlatformSettings = { contact: {}, home: { order: [], hidden: [] } };

export function checkSettings(raw: unknown): Check<PlatformSettings> {
  if (!obj(raw)) return { ok: false, errors: { form: 'The settings are not in the expected form.' } };
  const errors: Record<string, string> = Object.create(null);
  const c = obj(raw.contact) ? raw.contact : {};
  const contact: PlatformSettings['contact'] = {};
  const take = (k: 'email' | 'phone' | 'address' | 'hours', max: number, test?: RegExp, msg = 'Plain text only, not too long.') => {
    const v = c[k];
    if (v === undefined || v === '') return;
    const t = cleanText(v, max);
    if (!t || (test && !test.test(t))) { errors[`contact.${k}`] = msg; return; }
    contact[k] = k === 'email' ? t.toLowerCase() : t;
  };
  take('email', 120, /^[^\s@]{1,64}@[a-z0-9.-]{1,120}\.[a-z]{2,}$/i, 'Use an email address like help@example.com.');
  take('phone', 24, /^\+?[0-9][0-9 ()-]{5,22}$/, 'Use a phone number like +880 1712 345678.');
  take('address', 160);
  take('hours', 80);
  const h = obj(raw.home) ? raw.home : {};
  const ids = HOME_SECTIONS.map((s) => s.id) as string[];
  const list = (v: unknown, k: string): HomeSection[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => !ids.includes(String(x))) || new Set(v).size !== v.length) { errors[`home.${k}`] = 'Unknown or repeated section.'; return []; }
    return v.map(String) as HomeSection[];
  };
  const home = { order: list(h.order, 'order'), hidden: list(h.hidden, 'hidden') };
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, config: { contact, home } };
}

/** Home page sections in the configured order (unlisted ones keep the shipped order), hidden ones removed. */
export function homeSections(s: PlatformSettings | null | undefined): HomeSection[] {
  const shipped = HOME_SECTIONS.map((x) => x.id) as HomeSection[];
  if (!s) return shipped;
  const ordered = [...s.home.order.filter((x) => shipped.includes(x)), ...shipped.filter((x) => !s.home.order.includes(x))];
  return ordered.filter((x) => !s.home.hidden.includes(x));
}

/* ------------------------------ Announcements ------------------------------ */
export interface Announcement {
  id: string; on: boolean; audience: 'client' | 'staff'; tone: 'info' | 'pending' | 'success';
  text: { en: string; bn?: string }; href?: string; startsAt?: string; endsAt?: string;
}
export interface BannersConfig { items: Announcement[] }
export const EMPTY_BANNERS: BannersConfig = { items: [] };
export const MAX_BANNERS = 5;

export function checkBanners(raw: unknown): Check<BannersConfig> {
  if (!obj(raw) || !Array.isArray(raw.items)) return { ok: false, errors: { form: 'The announcements are not in the expected form.' } };
  if (raw.items.length > MAX_BANNERS) return { ok: false, errors: { form: `At most ${MAX_BANNERS} announcements.` } };
  const errors: Record<string, string> = Object.create(null);
  const items: Announcement[] = [];
  const seen = new Set<string>();
  raw.items.forEach((b, n) => {
    const at = `item${n + 1}`;
    if (!obj(b)) { errors[at] = 'Not an announcement.'; return; }
    const id = typeof b.id === 'string' && /^[a-z0-9]{4,16}$/.test(b.id) && !seen.has(b.id) ? b.id : null;
    if (!id) { errors[at] = 'Bad or repeated announcement id.'; return; }
    seen.add(id);
    const audience = b.audience === 'staff' ? 'staff' : b.audience === 'client' ? 'client' : null;
    const tone = b.tone === 'pending' || b.tone === 'success' || b.tone === 'info' ? b.tone : null;
    const t = obj(b.text) ? b.text : {};
    const en = cleanText(t.en, 200);
    const bn = t.bn === undefined || t.bn === '' ? undefined : cleanText(t.bn, 200);
    if (!audience) { errors[`${at}.audience`] = 'Choose customers or staff.'; return; }
    if (!tone) { errors[`${at}.tone`] = 'Choose a style.'; return; }
    if (!en) { errors[`${at}.en`] = 'English text: 1-200 characters, plain text.'; return; }
    if (bn === null) { errors[`${at}.bn`] = 'Bangla text: up to 200 characters, plain text.'; return; }
    const href = b.href === undefined || b.href === '' ? undefined : cleanPath(b.href);
    if (href === null) { errors[`${at}.href`] = 'Links go to a page of this site, like /support.'; return; }
    const time = (v: unknown, k: string) => {
      if (v === undefined || v === '') return undefined;
      const d = typeof v === 'string' && v.length <= 40 ? new Date(v) : null;
      if (!d || Number.isNaN(d.getTime())) { errors[`${at}.${k}`] = 'Use a date and time.'; return undefined; }
      return d.toISOString();
    };
    const startsAt = time(b.startsAt, 'startsAt'), endsAt = time(b.endsAt, 'endsAt');
    if (startsAt && endsAt && endsAt <= startsAt) { errors[`${at}.endsAt`] = 'The end must be after the start.'; return; }
    items.push({ id, on: b.on === true, audience, tone, text: bn ? { en, bn } : { en }, ...(href ? { href } : {}), ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}) });
  });
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, config: { items } };
}

/** Announcements to show now to customers or staff. */
export function activeBanners(cfg: BannersConfig | null | undefined, audience: Announcement['audience'], now = Date.now()): Announcement[] {
  return (cfg?.items ?? []).filter((b) => b.on && b.audience === audience
    && (!b.startsAt || Date.parse(b.startsAt) <= now) && (!b.endsAt || Date.parse(b.endsAt) > now));
}

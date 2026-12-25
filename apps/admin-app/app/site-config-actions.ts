'use server';
// Dynamic platform (owner's brief, 2026-12-12): Design Studio, Menus, Website settings, Announcements.
// Server actions are public endpoints: every one checks the signed-in staff member and the permission itself, and
// SiteConfigService checks every value against the fixed list of allowed settings. Every write goes to the audit log.
// Presentation only: nothing here can touch balances, trades, customer security data or the developer switches.
import { revalidatePath } from 'next/cache';
import type { Permission } from '@helogen/staff';
import { services } from '@/lib/services';
import { requireStaff, currentStaff } from '@/lib/session';
import { siteConfig, staffSite } from '@/lib/site-config';
import type { ConfigKind, ConfigScope } from '@helogen/content';
import type { AdminState } from './actions';
import { redirect } from 'next/navigation';
import { ROLES } from '@helogen/staff';
import { STAFF_NAV_CATALOG } from '@/lib/nav';
import { CLIENT_NAV_CATALOG } from '@/lib/site-config';
import { HOME_SECTIONS, MAX_BANNERS, TRADER_FEATURES, TRADER_METHODS } from '@helogen/content';
import { randomBytes } from 'node:crypto';

export interface ConfigResult { ok: boolean; message: string; errors?: Record<string, string>; id?: string }

const KINDS: Record<ConfigKind, { publish: Permission; draft: Permission; path: string; name: string }> = {
  design: { publish: 'design.publish', draft: 'design.edit', path: '/design', name: 'design' },
  navigation: { publish: 'navigation.manage', draft: 'navigation.manage', path: '/navigation', name: 'menu' },
  settings: { publish: 'settings.manage', draft: 'settings.manage', path: '/site-settings', name: 'website settings' },
  banners: { publish: 'banners.manage', draft: 'banners.manage', path: '/announcements', name: 'announcements' },
  trader: { publish: 'settings.manage', draft: 'settings.manage', path: '/trader-section', name: 'trader section' },
};
const kindOf = (k: unknown): ConfigKind | null => (typeof k === 'string' && Object.hasOwn(KINDS, k) ? (k as ConfigKind) : null);
const scopeOf = (s: unknown): ConfigScope | null => (s === 'client' || s === 'admin' || s === 'all' ? s : null);
const idOf = (v: unknown): string | null => (v === null ? null : typeof v === 'string' && /^\d{1,18}$/.test(v) ? v : 'bad');
const NO_DB: ConfigResult = { ok: false, message: 'The staff panel needs the database.' };
const BAD: ConfigResult = { ok: false, message: 'This setting does not exist.' };

async function audit(staffId: string, action: string, target: string, details: Record<string, unknown>) {
  const s = await services();
  await s?.staff.audit(staffId, action, target, details);
}

/** The published stamp, so open staff pages pick up a new look or menu (signed-in staff only). */
export async function siteStampAction(): Promise<string | null> {
  const cur = await currentStaff();
  if (!cur) return null;
  return (await staffSite()).stamp;
}

export async function saveDraftAction(kind: unknown, scope: unknown, data: unknown): Promise<ConfigResult> {
  const k = kindOf(kind), sc = scopeOf(scope);
  const { staff } = await requireStaff(k ? KINDS[k].draft : 'design.edit');
  if (!k || !sc) return BAD;
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.saveDraft(staff.id, k, sc, data);
  if (!r.ok) return { ok: false, message: r.message, errors: r.errors };
  await audit(staff.id, 'config.draft_saved', `${k}:${sc}`, {});
  return { ok: true, message: 'Draft saved. Customers do not see it until you publish.' };
}

export async function discardDraftAction(kind: unknown, scope: unknown): Promise<ConfigResult> {
  const k = kindOf(kind), sc = scopeOf(scope);
  const { staff } = await requireStaff(k ? KINDS[k].draft : 'design.edit');
  if (!k || !sc) return BAD;
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.discardDraft(k, sc);
  if (!r.ok) return { ok: false, message: r.message };
  if (r.value) await audit(staff.id, 'config.draft_discarded', `${k}:${sc}`, {});
  revalidatePath(KINDS[k].path);
  return { ok: true, message: r.value ? 'Draft removed.' : 'There was no draft.' };
}

export async function publishAction(kind: unknown, scope: unknown, data: unknown, note: unknown, expected: unknown): Promise<ConfigResult> {
  const k = kindOf(kind), sc = scopeOf(scope);
  const { staff } = await requireStaff(k ? KINDS[k].publish : 'design.publish');
  if (!k || !sc) return BAD;
  const exp = idOf(expected);
  if (exp === 'bad') return BAD;
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.publish(staff.id, k, sc, data, { note: typeof note === 'string' ? note.slice(0, 400) : undefined, expected: exp });
  if (!r.ok) return { ok: false, message: r.message, errors: r.errors };
  await audit(staff.id, 'config.published', `${k}:${sc}`, { version: r.value.id });
  revalidatePath(KINDS[k].path);
  return { ok: true, message: `Published. The ${KINDS[k].name} shows on the site within a few seconds.`, id: r.value.id };
}

export async function restoreAction(kind: unknown, scope: unknown, versionId: unknown, expected: unknown): Promise<ConfigResult> {
  const k = kindOf(kind), sc = scopeOf(scope);
  const { staff } = await requireStaff(k ? KINDS[k].publish : 'design.publish');
  if (!k || !sc) return BAD;
  const exp = idOf(expected);
  if (exp === 'bad') return BAD;
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.restore(staff.id, k, sc, versionId, exp);
  if (!r.ok) return { ok: false, message: r.message };
  await audit(staff.id, 'config.restored', `${k}:${sc}`, { version: r.value.id, from: String(versionId) });
  revalidatePath(KINDS[k].path);
  return { ok: true, message: `Version ${String(versionId)} is live again.`, id: r.value.id };
}

export async function previousAction(kind: unknown, scope: unknown, expected: unknown): Promise<ConfigResult> {
  const k = kindOf(kind), sc = scopeOf(scope);
  const { staff } = await requireStaff(k ? KINDS[k].publish : 'design.publish');
  if (!k || !sc) return BAD;
  const exp = idOf(expected);
  if (exp === 'bad') return BAD;
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.previous(staff.id, k, sc, exp);
  if (!r.ok) return { ok: false, message: r.message };
  await audit(staff.id, 'config.reverted', `${k}:${sc}`, { version: r.value.id });
  revalidatePath(KINDS[k].path);
  return { ok: true, message: 'The previous version is live again.', id: r.value.id };
}

export async function savePresetAction(name: unknown, data: unknown): Promise<ConfigResult> {
  const { staff } = await requireStaff('design.edit');
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.savePreset(staff.id, name, data);
  if (!r.ok) return { ok: false, message: r.message, errors: r.errors };
  await audit(staff.id, 'config.preset_saved', r.value.id, { name: String(name).slice(0, 40) });
  revalidatePath('/design');
  return { ok: true, message: 'Saved look added.', id: r.value.id };
}

export async function deletePresetAction(id: unknown): Promise<ConfigResult> {
  const { staff } = await requireStaff('design.edit');
  const svc = await siteConfig();
  if (!svc) return NO_DB;
  const r = await svc.deletePreset(id);
  if (!r.ok) return { ok: false, message: r.message };
  await audit(staff.id, 'config.preset_removed', String(id), { name: r.value.name });
  revalidatePath('/design');
  return { ok: true, message: `Removed "${r.value.name}".` };
}

/* ---------------- Form pages: Menus, Website settings, Announcements ---------------- */

const field = (fd: FormData, k: string, max = 400) => String(fd.get(k) ?? '').slice(0, max);
const num = (fd: FormData, k: string) => { const v = field(fd, k, 6).trim(); return v === '' ? undefined : /^\d{1,3}$/.test(v) ? Number(v) : -1; };
const expectedOf = (fd: FormData) => { const v = field(fd, 'expected', 20); return v === '' ? null : v; };
const formResult = (r: ConfigResult): AdminState => ({ ok: r.ok, message: r.ok ? r.message : `${r.message}${r.errors ? ' ' + Object.entries(r.errors).map(([k, m]) => `${k}: ${m}`).join(' ') : ''}` });

export async function publishNavFormAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  await requireStaff('navigation.manage');
  const scope = field(fd, 'scope', 10) === 'admin' ? 'admin' : 'client';
  const cat = scope === 'admin' ? STAFF_NAV_CATALOG : CLIENT_NAV_CATALOG;
  const groups: Record<string, unknown> = {}, items: Record<string, unknown> = {};
  for (const id of cat.groups) groups[id] = { order: num(fd, `g:${id}:order`), hidden: fd.get(`g:${id}:hidden`) === 'on' || undefined };
  for (const id of cat.items) items[id] = {
    order: num(fd, `i:${id}:order`), hidden: fd.get(`i:${id}:hidden`) === 'on' || undefined,
    ...(scope === 'admin' ? { label: field(fd, `i:${id}:label`, 80).trim() || undefined, hideFor: ROLES.filter((r) => fd.get(`i:${id}:hide:${r}`) === 'on') } : {}),
  };
  return formResult(await publishAction('navigation', scope, { groups, items }, field(fd, 'note', 400), expectedOf(fd)));
}

export async function publishSettingsFormAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  await requireStaff('settings.manage');
  const order = HOME_SECTIONS.map((s) => ({ id: s.id, n: num(fd, `home:${s.id}:order`) })).filter((x) => x.n !== undefined);
  if (order.some((x) => x.n === -1)) return { message: 'Order is a whole number from 0 to 999.' };
  const data = {
    contact: { email: field(fd, 'email', 200), phone: field(fd, 'phone', 60), address: field(fd, 'address', 300), hours: field(fd, 'hours', 160) },
    home: { order: order.sort((a, b) => a.n! - b.n!).map((x) => x.id), hidden: HOME_SECTIONS.filter((s) => fd.get(`home:${s.id}:hidden`) === 'on').map((s) => s.id) },
  };
  return formResult(await publishAction('settings', 'all', data, field(fd, 'note', 400), expectedOf(fd)));
}

export async function publishBannersFormAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  await requireStaff('banners.manage');
  const items: unknown[] = [];
  for (let n = 0; n < MAX_BANNERS + 1; n++) {
    const p = `b${n}:`;
    if (!fd.has(`${p}en`) || fd.get(`${p}remove`) === 'on') continue;
    const en = field(fd, `${p}en`, 400).trim();
    const existing = field(fd, `${p}id`, 20);
    if (!existing && !en) continue; // the empty "new announcement" row
    items.push({
      id: existing || randomBytes(5).toString('hex'), on: fd.get(`${p}on`) === 'on', audience: field(fd, `${p}audience`, 10), tone: field(fd, `${p}tone`, 10),
      text: { en, bn: field(fd, `${p}bn`, 400).trim() }, href: field(fd, `${p}href`, 120).trim(),
      startsAt: field(fd, `${p}startsAt`, 40), endsAt: field(fd, `${p}endsAt`, 40),
    });
  }
  return formResult(await publishAction('banners', 'all', { items }, field(fd, 'note', 400), expectedOf(fd)));
}

/** Restore button in a version table: back to the page with the result. */
export async function restoreFormAction(fd: FormData): Promise<void> {
  const k = kindOf(field(fd, 'kind', 20));
  await requireStaff(k ? KINDS[k].publish : 'design.publish');
  if (!k) redirect('/');
  const r = field(fd, 'version', 20) === 'previous'
    ? await previousAction(k, field(fd, 'scope', 10), expectedOf(fd))
    : await restoreAction(k, field(fd, 'scope', 10), field(fd, 'version', 20), expectedOf(fd));
  const scope = field(fd, 'scope', 10);
  redirect(`${KINDS[k].path}?${scope === 'admin' ? 'scope=admin&' : ''}${r.ok ? 'restored=1' : 'failed=1'}`);
}

/** Trader section (owner 2026-12-13): feature switches and Deposit/Withdrawal card texts. Admin only. */
export async function publishTraderFormAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  await requireStaff('settings.manage');
  const features: Record<string, boolean> = {};
  for (const f of TRADER_FEATURES) {
    const v = field(fd, `f:${f.key}`, 8);
    if (v === 'on') features[f.key] = true; else if (v === 'off') features[f.key] = false;
  }
  const usd = (k: string) => { const v = field(fd, k, 12).replace(/[,\s]/g, ''); return v === '' ? undefined : /^\d{1,9}$/.test(v) ? Number(v) : -1; };
  const methods: Record<string, unknown> = {};
  for (const m of TRADER_METHODS) {
    const p = `m:${m.id}:`;
    const e = {
      hidden: fd.get(`${p}hidden`) === 'on' || undefined, order: num(fd, `${p}order`),
      name: field(fd, `${p}name`, 60).trim() || undefined, time: field(fd, `${p}time`, 60).trim() || undefined,
      fee: field(fd, `${p}fee`, 30).trim() || undefined, min: usd(`${p}min`), max: usd(`${p}max`),
    };
    if (Object.values(e).some((v) => v !== undefined)) methods[m.id] = e;
  }
  return formResult(await publishAction('trader', 'client', { features, methods }, field(fd, 'note', 400), expectedOf(fd)));
}

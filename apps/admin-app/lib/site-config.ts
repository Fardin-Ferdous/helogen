/**
 * The published configuration (owner's "fully dynamic platform" brief, 2026-12-12) for the staff panel: the
 * Design Studio, Menus, Website settings and Announcements pages edit it, and this panel's own look, menu and staff
 * announcements come from it. Server-side only. Flag site.dynamic_config (default on): off = shipped look and menu.
 */
import { FlagRegistry } from '@helogen/flags';
import { SiteConfigService, designOutput, applyNav, activeBanners, EMPTY_DESIGN, EMPTY_NAV, EMPTY_BANNERS, type NavCatalog, type DesignConfig, type NavConfig, type BannersConfig } from '@helogen/content';
import type { Role } from '@helogen/staff';
import { CLIENT_NAV } from '@helogen/ui';
import { deps } from './deps';
import { STAFF_NAV_CATALOG } from './nav';

/** The customer site's menu entries (the same list the customer site checks against). */
export const CLIENT_NAV_CATALOG: NavCatalog = {
  groups: CLIENT_NAV.map((g) => g.id),
  items: [...new Set(CLIENT_NAV.flatMap((g) => g.items.map((i) => i.id)))],
  locked: ['accounts'],
};

const flags = new FlagRegistry();
flags.register({ key: 'site.dynamic_config', description: 'Staff panel look, menu and staff announcements from the published configuration (Design Studio). Off = the shipped look', defaultOn: true });
export const dynamicOn = () => flags.isOn('site.dynamic_config');

const g = globalThis as typeof globalThis & { __helogenStaffSiteConfig2?: Promise<SiteConfigService | null> };
export function siteConfig(): Promise<SiteConfigService | null> {
  return (g.__helogenStaffSiteConfig2 ??= deps().then((d) => (d?.query ? new SiteConfigService({ query: d.query, navCatalog: (s) => (s === 'client' ? CLIENT_NAV_CATALOG : STAFF_NAV_CATALOG) }) : null)));
}

/** This panel's look, menu settings and staff announcements (shipped ones when off or the database is away). */
export async function staffSite(): Promise<{ stamp: string; design: DesignConfig; nav: NavConfig; banners: BannersConfig }> {
  const shipped = { stamp: 'shipped', design: EMPTY_DESIGN, nav: EMPTY_NAV, banners: EMPTY_BANNERS };
  if (!dynamicOn()) return shipped;
  const s = await siteConfig();
  if (!s) return shipped;
  try {
    const live = await s.live();
    return {
      stamp: live.stamp,
      design: (live.entries['design:admin']?.data as DesignConfig | undefined) ?? EMPTY_DESIGN,
      nav: (live.entries['navigation:admin']?.data as NavConfig | undefined) ?? EMPTY_NAV,
      banners: (live.entries['banners:all']?.data as BannersConfig | undefined) ?? EMPTY_BANNERS,
    };
  } catch { return shipped; }
}
export const staffDesign = async () => designOutput((await staffSite()).design);
export function staffMenu<G extends { label: string; items: { href: string; label: string }[] }>(groups: G[], nav: NavConfig, roles: readonly Role[]) {
  // applyNav keys on id: use the group label and the page address. Never adds an entry.
  const out = applyNav(groups.map((g) => ({ id: g.label, label: g.label, items: g.items.map((i) => ({ id: i.href, ...i })) })), nav, { roles, labels: true });
  return out.map((g) => ({ label: g.label, items: g.items.map(({ href, label }) => ({ href, label })) }));
}
export const staffNotices = (b: BannersConfig) => activeBanners(b, 'staff');

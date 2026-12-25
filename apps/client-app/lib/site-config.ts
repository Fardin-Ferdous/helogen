/**
 * Published look, menu, platform settings and announcements from the staff panel (owner's "fully dynamic platform"
 * brief, 2026-12-12), for this server. One small database read every 3 seconds at most; when the database is away
 * or the flag site.dynamic_config is off, the shipped look and menu are used. Presentation only: balances, orders,
 * prices and every money or trading rule keep coming from their own services.
 */
import { SiteConfigService, EMPTY_TRADER, type TraderConfig, designOutput, applyNav, activeBanners, homeSections, EMPTY_DESIGN, EMPTY_NAV, EMPTY_SETTINGS, EMPTY_BANNERS, type LiveSet, type DesignConfig, type NavConfig, type PlatformSettings, type BannersConfig, type NavCatalog } from '@helogen/content';
import { CLIENT_NAV, type NavGroup } from '@helogen/ui';
import { deps } from './deps';
import { env } from './env';
import { withDemoNotice } from './demo-notice';
import { lookFlags } from './look';
import { setTraderFeatures, onTraderRefresh } from './trader-overrides';

/** The customer menu entries that exist (staff can hide and reorder these, never add one). Accounts is always shown. */
export const CLIENT_NAV_CATALOG: NavCatalog = {
  groups: CLIENT_NAV.map((g) => g.id),
  items: [...new Set(CLIENT_NAV.flatMap((g) => g.items.map((i) => i.id)))],
  locked: ['accounts'],
};

const g = globalThis as typeof globalThis & { __helogenSiteConfig2?: Promise<SiteConfigService | null> };
function service(): Promise<SiteConfigService | null> {
  return (g.__helogenSiteConfig2 ??= deps().then((d) => (d.query ? new SiteConfigService({ query: d.query, navCatalog: (s) => (s === 'client' ? CLIENT_NAV_CATALOG : null) }) : null)));
}

export interface SiteView { stamp: string; design: DesignConfig; nav: NavConfig; settings: PlatformSettings; banners: BannersConfig; trader: TraderConfig }
const SHIPPED: SiteView = { stamp: 'shipped', design: EMPTY_DESIGN, nav: EMPTY_NAV, settings: EMPTY_SETTINGS, banners: EMPTY_BANNERS, trader: EMPTY_TRADER };

onTraderRefresh(() => siteView());

export async function siteView(): Promise<SiteView> {
  const v = await readView();
  setTraderFeatures(v.trader.features);
  return v;
}

async function readView(): Promise<SiteView> {
  if (!lookFlags().isOn('site.dynamic_config')) return SHIPPED;
  const s = await service();
  if (!s) return SHIPPED;
  let live: LiveSet;
  try { live = await s.live(); } catch { return SHIPPED; } // first read failed: shipped look, never an error page
  const e = live.entries;
  return {
    stamp: live.stamp,
    design: (e['design:client']?.data as DesignConfig | undefined) ?? EMPTY_DESIGN,
    nav: (e['navigation:client']?.data as NavConfig | undefined) ?? EMPTY_NAV,
    settings: (e['settings:all']?.data as PlatformSettings | undefined) ?? EMPTY_SETTINGS,
    banners: (e['banners:all']?.data as BannersConfig | undefined) ?? EMPTY_BANNERS,
    trader: (e['trader:client']?.data as TraderConfig | undefined) ?? EMPTY_TRADER,
  };
}

export const siteDesign = async () => designOutput((await siteView()).design);
export const siteNav = async (groups: readonly NavGroup[] = CLIENT_NAV): Promise<NavGroup[]> => applyNav(groups, (await siteView()).nav);
export const siteBanners = async () => withDemoNotice(activeBanners((await siteView()).banners, 'client'), env.DEMO_SITE);
export const siteHome = async () => homeSections((await siteView()).settings);
export const siteContact = async () => (await siteView()).settings.contact;
export const siteTrader = async () => (await siteView()).trader;

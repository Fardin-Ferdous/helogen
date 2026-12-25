import type { ReactNode } from 'react';
import { requireMoneyActor, money, moneyAccounts } from '@/lib/money';
import { kyc } from '@/lib/kyc';
import { lookFlags } from '@/lib/look';
import { avatarMeta } from '@/lib/avatar';
import { controls } from '@/lib/controls';
import { siteNav, siteBanners } from '@/lib/site-config';
import { Shell } from './shell';
import { walletChains } from '@/lib/wallet/networks';

// Convenience only: every page and action below checks the session again itself.
export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, actor, moneyActor } = await requireMoneyActor();
  // Total balance for the top bar: the wallet plus every active real account in the wallet's currency
  // (other currencies are not added up: no conversion without a saved rate, rule 14). 0 without a database.
  const list = (await money()) ? await moneyAccounts(moneyActor, actor) : null;
  const wallet = list?.find((a) => a.kind === 'wallet');
  const currency = wallet?.currency ?? 'USD';
  const total = (list ?? []).filter((a) => a.currency === currency).reduce((n, a) => n + BigInt(a.balanceMinor), 0n);
  // "Fill in your details" banner until the NID is approved (real deposits and trading need it; demo needs nothing).
  const k = await kyc();
  const a = k ? await k.kyc.allowance(user.id) : null;
  const banner = !a ? null : a.deposit === 'review' ? 'review' : a.tradingPaused ? 'todo' : null;
  const look = lookFlags();
  // Menu and announcements published in the staff panel (presentation only; every page still checks itself).
  const [nav, notices, photo] = await Promise.all([siteNav(), siteBanners(), look.isOn('profile.photo') ? avatarMeta(user.id).catch(() => null) : null]);
  return (
    <Shell email={user.email} userRef={user.id.slice(0, 8).toUpperCase()} totalMinor={total.toString()} currency={currency} banner={banner} nav={nav} notices={notices.map(({ id, tone, text, href }) => ({ id, tone, text, href }))} space={look.isOn('dashboard.space')} markets={look.isOn('markets.page')} topLinks={look.isOn('shell.top_links')} coins={look.isOn('fx.coin_drift')} still={look.isOn('dashboard.still_sky')} earth={look.isOn('dashboard.earth')} stars={look.isOn('dashboard.stars')} glow={look.isOn('dashboard.soft_glow')} pro={look.isOn('dashboard.pro_look')} slate={look.isOn('dashboard.slate_look')} home={look.isOn('dashboard.home')} avatarVersion={photo?.version ?? null} metamask={controls().flags.isOn('wallet.metamask') ? walletChains() : null}>
      {children}
    </Shell>
  );
}

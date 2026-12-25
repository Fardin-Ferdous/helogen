'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { METAMASK_OPEN_EVENT, type WalletChain } from '@/lib/wallet/core';
import { MetaMaskDrawer } from './metamask-drawer';
import { AVATAR_EVENT } from './accounts/avatar-event';
import { AppShell, Sidebar, TopBar, CLIENT_NAV, Illustration, StatusPill, useUI, type TopBarLink, type QuickLink, type NavGroup } from '@helogen/ui';
import { logoutAction } from '../(auth)/actions';
import { setPrefAction } from '../prefs-actions';
import { SpaceBackdrop } from '../fx/space-backdrop';

const APPS: TopBarLink[] = [
  { labelKey: 'nav.accounts', href: '/accounts' },
  { labelKey: 'nav.deposit', href: '/deposit' },
  { labelKey: 'nav.analytics', href: '/analytics' },
  { labelKey: 'nav.social', href: '/social' },
  { labelKey: 'nav.referral', href: '/referral' },
  { labelKey: 'nav.support', href: '/support' },
];
const PROFILE: TopBarLink[] = [
  { labelKey: 'nav.verification', href: '/verification' },
  { labelKey: 'nav.security', href: '/security' },
  { labelKey: 'nav.settings', href: '/settings' },
];

/** Main pages across the top bar on wide screens. */
const QUICK: (QuickLink & { id: string })[] = [
  { id: 'markets', labelKey: 'nav.markets', href: '/markets' },
  { id: 'accounts', labelKey: 'nav.accounts', href: '/accounts' },
  { id: 'deposit', labelKey: 'nav.deposit', href: '/deposit' },
  { id: 'withdraw', labelKey: 'nav.withdraw', href: '/withdraw' },
  { id: 'history', labelKey: 'nav.history', href: '/history' },
];

/**
 * MetaMask button next to the total balance (owner 2026-12-13): opens the MetaMask wallet in a panel from the right
 * and asks MetaMask to show itself (connect when not connected, else the account picker). On the wallet page itself
 * it just asks MetaMask again. A new-tab click still goes to the full page.
 */
function MetaMaskButton({ onOpen }: { onOpen: () => void }) {
  const path = usePathname();
  return (
    <a className="h-iconbtn" href="/metamask?open=1" aria-label="MetaMask" title="MetaMask" aria-haspopup="dialog"
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (path === '/metamask') window.dispatchEvent(new Event(METAMASK_OPEN_EVENT));
        else onOpen();
      }}>
      <img src="/brand/metamask-fox.svg" alt="" width={24} height={24} />
    </a>
  );
}
/** An announcement published in the staff panel (already checked on the server: plain text, own-site link). */
export interface Notice { id: string; tone: 'info' | 'pending' | 'success'; text: { en: string; bn?: string }; href?: string }

export function Shell({ email, userRef, totalMinor, currency, banner, nav, notices = [], space = false, markets = false, topLinks = false, coins = false, still = false, earth = true, stars = true, glow = false, pro = false, slate = false, home = false, metamask = null, avatarVersion = null, children }: { email: string; userRef: string; totalMinor: string; currency: string; banner: 'todo' | 'review' | null; nav?: NavGroup[]; notices?: Notice[]; space?: boolean; markets?: boolean; topLinks?: boolean; coins?: boolean; still?: boolean; earth?: boolean; stars?: boolean; glow?: boolean; pro?: boolean; slate?: boolean; home?: boolean; metamask?: WalletChain[] | null; avatarVersion?: number | null; children: ReactNode }) {
  const { t, locale } = useUI();
  const router = useRouter();
  const path = usePathname();
  // The Markets link only shows while its page is switched on (flag markets.page).
  // The menu as published in the staff panel (hidden / reordered entries); the server never adds an entry.
  const [wallet, setWallet] = useState(false);
  // The profile photo: from the server, then live when it is saved or removed on My accounts (no reload needed).
  const [photo, setPhoto] = useState<number | null>(avatarVersion);
  useEffect(() => { setPhoto(avatarVersion); }, [avatarVersion]);
  useEffect(() => {
    const on = (e: Event) => { const v = (e as CustomEvent<number | null>).detail; setPhoto(typeof v === 'number' && Number.isFinite(v) ? v : null); };
    window.addEventListener(AVATAR_EVENT, on);
    return () => window.removeEventListener(AVATAR_EVENT, on);
  }, []);
  useEffect(() => { setWallet(false); }, [path]);
  const base = nav ?? [...CLIENT_NAV];
  const groups: NavGroup[] = base.map((g) => ({ ...g, items: g.items.filter((i) => (markets || i.id !== 'markets') && (metamask || i.id !== 'metamask') && (home || i.id !== 'dashboard')) })).filter((g) => g.items.length);
  const items = groups.flatMap((g) => g.items);
  const active = items.find((i) => path === i.href || path.startsWith(`${i.href}/`));
  // Pages that are not in the menu light up the entry they belong to (MetaMask is a way to deposit); any other page
  // lights up nothing, instead of wrongly marking "My accounts".
  const lit = active ?? (path === '/metamask' || path.startsWith('/metamask/') ? items.find((i) => i.id === 'metamask') ?? items.find((i) => i.id === 'deposit') : undefined);
  const quick = topLinks ? QUICK.filter((q) => (markets || q.id !== 'markets') && items.some((i) => i.id === q.id)).map(({ id, ...q }) => ({ ...q, on: active?.id === id })) : [];
  return (
    <>
    {space && !slate ? <SpaceBackdrop coins={coins} still={still} earth={earth} stars={stars} glow={glow} pro={pro} /> : null}
    <AppShell
      look={slate ? 'slate' : undefined}
      sidebar={<Sidebar groups={groups} active={lit?.id ?? ''} homeHref={home ? '/dashboard' : '/accounts'} promo={{ labelKey: 'nav.refer', href: '/referral' }} />}
      topbar={
        <TopBar
          crumb={active?.id === 'dashboard' ? t('dash.welcome') : active?.labelKey ? t(active.labelKey) : ''}
          quick={quick}
          totalMinor={BigInt(totalMinor)}
          currency={currency}
          userName={email}
          avatarSrc={photo ? `/api/avatar?v=${photo}` : null}
          userId={userRef}
          helpHref="/support"
          walletAction={metamask ? <MetaMaskButton onOpen={() => setWallet(true)} /> : undefined}
          apps={APPS}
          profileLinks={PROFILE}
          signOut={
            <form action={logoutAction}>
              <button type="submit" className="h-btn h-btn--ghost h-btn--md h-btn--full">{t('auth.logout')}</button>
            </form>
          }
          onToggleLocale={async () => { await setPrefAction('locale', locale === 'en' ? 'bn' : 'en'); router.refresh(); }}
        />
      }
      banner={
        notices.length || banner ? (
          <>
          {notices.map((n) => (
            <section key={n.id} className="h-app-banner" aria-label={t('notice.label')} role={n.tone === 'pending' ? 'alert' : 'status'}>
              <StatusPill tone={n.tone}>{t('notice.label')}</StatusPill>
              <p className="h-app-banner__text">{(locale === 'bn' && n.text.bn) || n.text.en}</p>
              {n.href ? <div className="h-app-banner__actions"><a className="h-btn h-btn--secondary h-btn--md" href={n.href}>{t('kyc.banner.learn')}</a></div> : null}
            </section>
          ))}
          {banner ? (
          <section className="h-app-banner" aria-label={t('nav.verification')}>
            <span className="h-app-banner__icon h-app-banner__icon--art"><Illustration name="idcard" size={52} /></span>
            <p className="h-app-banner__text">{t(banner === 'review' ? 'kyc.banner.review' : 'kyc.banner.text')}</p>
            <div className="h-app-banner__actions">
              <a className="h-btn h-btn--secondary h-btn--md" href="/support/help/verify-identity">{t('kyc.banner.learn')}</a>
              {banner === 'todo' ? <a className="h-btn h-btn--primary h-btn--md" href="/verification">{t('kyc.banner.complete')}</a> : null}
            </div>
          </section>
          ) : null}
          </>
        ) : null
      }
    >
      {children}
    </AppShell>
    {metamask && wallet ? <MetaMaskDrawer chains={metamask} onClose={() => setWallet(false)} /> : null}
    </>
  );
}

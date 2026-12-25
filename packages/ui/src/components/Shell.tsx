'use client';

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUI } from './UIProvider.tsx';
import { IconButton } from './Button.tsx';
import { formatMoney, LOCALES, type MessageKey } from '../i18n/index.ts';

import { CLIENT_NAV, type NavItem, type NavIcon, type NavGroup } from './nav.ts';
export { CLIENT_NAV, type NavItem, type NavIcon, type NavGroup };

/* ------------------------------------------------------------------ */
/* Icons (inline, decorative)                                          */
/* ------------------------------------------------------------------ */
const svg = (d: ReactNode, size = 18) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
// Functions, not elements: no JSX runs when the package is imported (server code imports it too).
const GROUP_ICONS: Record<NavIcon, () => ReactNode> = {
  trading: () => svg(<><path d="M6 4v16M18 4v16" /><rect x="4" y="8" width="4" height="7" rx="1" /><rect x="16" y="6" width="4" height="9" rx="1" /></>),
  payments: () => svg(<><path d="M4 7a2 2 0 012-2h11a1 1 0 011 1v2" /><rect x="4" y="7" width="16" height="12" rx="2" /><circle cx="16" cy="13" r="1.3" /></>),
  insights: () => svg(<><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M9 9h6M9 13h6M9 17h3" /></>),
  benefits: () => svg(<><circle cx="12" cy="9" r="5" /><path d="M8.5 13.5L7 20l5-2.5L17 20l-1.5-6.5" /></>),
  support: () => svg(<path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" />),
  profile: () => svg(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.5 18a6 6 0 0111 0" /></>),
  overview: () => svg(<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>),
  dealing: () => svg(<><path d="M4 17l5-5 4 3 7-8" /><path d="M15 7h5v5" /></>),
  reports: () => svg(<><path d="M5 20V10M12 20V4M19 20v-7" /></>),
  customers: () => svg(<><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0111 0" /><circle cx="17" cy="9" r="2.4" /><path d="M15.5 14.2A4.5 4.5 0 0121 18.5" /></>),
  system: () => svg(<><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /></>),
};
/** A nav entry's text: its plain label when given, else its catalogue message. */
const labelOf = (t: (k: MessageKey) => string, x: { label?: string; labelKey?: MessageKey }) => x.label ?? (x.labelKey ? t(x.labelKey) : '');
const Chevron = () => svg(<path d="M6 9l6 6 6-6" />, 16);
const ExternalIcon = () => svg(<><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" /></>, 15);
/** A side panel (box with a divider on the left): opens or closes the menu panel. */
const PanelIcon = () => svg(<><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" /></>, 20);
const PeopleIcon = () => svg(<><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0111 0" /><circle cx="17" cy="9" r="2.4" /><path d="M15.5 14.2A4.5 4.5 0 0121 18.5" /></>, 22);
const BellIcon = () => svg(<><path d="M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 004 0" /></>);
const ThemeIcon = () => svg(<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />);
const GlobeIcon = () => svg(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18" /></>);
const HelpIcon = () => svg(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2" /><path d="M12 17h.01" /></>);
const AppsIcon = () => svg(<>{[5, 12, 19].flatMap((y) => [5, 12, 19].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="currentColor" stroke="none" />))}</>);
const UserIcon = () => svg(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.5 18a6 6 0 0111 0" /></>, 20);

/* ------------------------------------------------------------------ */
/* Shell state: collapsed rail (remembered in this browser)            */
/* ------------------------------------------------------------------ */
interface ShellState { collapsed: boolean; setCollapsed: (v: boolean) => void }
const ShellCtx = createContext<ShellState>({ collapsed: false, setCollapsed: () => {} });
const RAIL_KEY = 'hx_nav_rail';

export function Sidebar({
  active,
  groups = CLIENT_NAV,
  footer,
  promo,
  homeHref = '/accounts',
  mark,
  brandName,
}: {
  active: string;
  groups?: readonly NavGroup[];
  footer?: ReactNode;
  /** e.g. the "Refer traders, earn commission" card */
  promo?: { labelKey: MessageKey; href: string };
  homeHref?: string;
  /** The logo beside the name (e.g. the interactive 3D crest). Default: the flat mark. */
  mark?: ReactNode;
  /** The name next to the logo. Default: the company name from the message catalogue (brand.company). */
  brandName?: string;
}) {
  const { t } = useUI();
  const { collapsed, setCollapsed } = useContext(ShellCtx);
  const activeGroup = groups.find((g) => g.items.some((i) => i.id === active))?.id;
  const [open, setOpen] = useState<Record<string, boolean>>(() => (activeGroup ? { [activeGroup]: true } : {}));
  useEffect(() => { if (activeGroup) setOpen((o) => (o[activeGroup] ? o : { ...o, [activeGroup]: true })); }, [activeGroup]);
  const base = useId();

  return (
    <nav className="h-sidebar" aria-label={t('nav.main')}>
      <div className="h-sidebar__top">
        <a className="h-brand" href={homeHref}>
          {mark ?? <span className="h-brand__mark" aria-hidden="true" />}
          {/* Short company name next to the mark (editable in the Admin CMS as brand.company). */}
          <span className="h-brand__name">{brandName ?? t('brand.company')}</span>
        </a>
        <button type="button" className="h-rail-btn" aria-pressed={collapsed} aria-label={t(collapsed ? 'nav.expand' : 'nav.collapse')} title={t(collapsed ? 'nav.expand' : 'nav.collapse')} onClick={() => setCollapsed(!collapsed)}>
          <PanelIcon />
        </button>
      </div>
      <ul className="h-nav-groups">
        {groups.map((g) => {
          const groupOn = g.id === activeGroup;
          if (g.href) {
            return (
              <li key={g.id} className="h-nav-group">
                <a href={g.href} className={clsx('h-nav-head', groupOn && 'h-nav-head--on')} aria-current={groupOn ? 'page' : undefined} title={collapsed ? labelOf(t, g) : undefined}>
                  <span className="h-nav-head__icon">{GROUP_ICONS[g.icon]()}</span>
                  <span className="h-nav-head__label">{labelOf(t, g)}</span>
                </a>
              </li>
            );
          }
          const isOpen = !!open[g.id] && !collapsed;
          const listId = `${base}-${g.id}`;
          return (
            <li key={g.id} className="h-nav-group">
              <button
                type="button"
                className={clsx('h-nav-head', groupOn && 'h-nav-head--on')}
                aria-expanded={isOpen}
                aria-controls={listId}
                title={collapsed ? labelOf(t, g) : undefined}
                onClick={() => {
                  if (collapsed) { setCollapsed(false); setOpen((o) => ({ ...o, [g.id]: true })); return; }
                  setOpen((o) => ({ ...o, [g.id]: !o[g.id] }));
                }}
              >
                <span className="h-nav-head__icon">{GROUP_ICONS[g.icon]()}</span>
                <span className="h-nav-head__label">{labelOf(t, g)}</span>
                <span className="h-nav-head__chev"><Chevron /></span>
              </button>
              <ul className="h-nav-list" id={listId} hidden={!isOpen}>
                {g.items.map((it) => {
                  const on = it.id === active;
                  return (
                    <li key={it.id}>
                      <a
                        href={it.href}
                        className={clsx('h-nav-item', on && 'h-nav-item--on')}
                        aria-current={on ? 'page' : undefined}
                        {...(it.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                      >
                        <span className="h-nav-item__label">{labelOf(t, it)}</span>
                        {it.badge ? <span className="h-nav-item__badge">{it.badge}</span> : null}
                        {it.external ? <span className="h-nav-item__ext"><ExternalIcon /><span className="h-sr">{t('nav.newTab')}</span></span> : null}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      <div className="h-sidebar__footer">
        {promo ? (
          <a className="h-promo" href={promo.href} title={collapsed ? t(promo.labelKey) : undefined}>
            <span className="h-promo__icon"><PeopleIcon /></span>
            <span className="h-promo__label">{t(promo.labelKey)}</span>
          </a>
        ) : null}
        {footer}
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Popover menus in the top bar                                        */
/* ------------------------------------------------------------------ */
export function MenuButton({ label, icon, children, className }: { label: string; icon: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className={clsx('h-menu', className)} ref={wrap}>
      <button ref={btn} type="button" className="h-iconbtn" aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {icon}
      </button>
      <div className="h-menu__panel" id={id} hidden={!open} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setOpen(false); }}>
        {children}
      </div>
    </div>
  );
}

export interface TopBarLink { labelKey: MessageKey; href: string; external?: boolean }
/** A main page link shown across the top bar on wide screens (exchange-style top menu). */
export interface QuickLink { labelKey: MessageKey; href: string; on?: boolean }

export function TopBar({
  crumb,
  totalMinor,
  currency = 'USD',
  unread = 0,
  userName,
  userId,
  onToggleTheme,
  onToggleLocale,
  helpHref = '/support',
  apps = [],
  profileLinks = [],
  signOut,
  quick = [],
  walletAction,
  userMeta,
  showLocale = true,
  avatarSrc,
  bellHref,
}: {
  crumb: string;
  /** Total balance shown in the top bar (minor units of `currency`). Left out: no balance (the staff portals). */
  totalMinor?: bigint | number;
  currency?: string;
  unread?: number;
  userName: string;
  userId: string;
  onToggleTheme?: () => void;
  onToggleLocale?: () => void;
  /** Help link; null hides it. */
  helpHref?: string | null;
  apps?: readonly TopBarLink[];
  profileLinks?: readonly TopBarLink[];
  /** The sign-out control (a form posting to the server). */
  signOut?: ReactNode;
  /** Main pages across the top on wide screens; the page name shows instead on smaller ones. */
  quick?: readonly QuickLink[];
  /** Optional control right after the total balance (the client app's MetaMask button). */
  walletAction?: ReactNode;
  /** The line under the name in the profile menu. Default: "ID <userId>". */
  userMeta?: string;
  /** Show the language button (default true). */
  showLocale?: boolean;
  /** The customer's own photo (same-site URL); shown instead of the initials. */
  avatarSrc?: string | null;
  /** Where the bell leads (the staff portals' work queues). Left out: the bell is a plain button. */
  bellHref?: string;
}) {
  const { t, theme, locale } = useUI();
  const initials = userName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const linkProps = (l: TopBarLink) => (l.external ? { target: '_blank', rel: 'noopener noreferrer' } : {});
  return (
    <header className="h-topbar" data-quick={quick.length ? 'true' : undefined}>
      <p className="h-topbar__crumb">{crumb}</p>
      {quick.length ? (
        <nav className="h-topbar__quick" aria-label={t('top.quick')}>
          <ul>
            {quick.map((l) => (
              <li key={l.href}><a href={l.href} className={clsx('h-quick', l.on && 'h-quick--on')} aria-current={l.on ? 'page' : undefined}>{t(l.labelKey)}</a></li>
            ))}
          </ul>
        </nav>
      ) : null}
      {totalMinor !== undefined ? (
        <a className="h-topbar__wallet" href="/accounts" title={t('top.totalNote', { currency })}>
          <span className="h-topbar__wallet-label">{t('top.total')}</span>
          <span className="h-num">{formatMoney(totalMinor, currency, { locale })}</span>
        </a>
      ) : null}
      {walletAction ?? null}
      <div className="h-topbar__tools">
        {onToggleTheme ? <IconButton label={t(theme === 'dark' ? 'top.theme.dark' : 'top.theme.light')} icon={<ThemeIcon />} onClick={onToggleTheme} /> : null}
        {showLocale ? <IconButton label={t('top.language', { lang: LOCALES[locale].label })} icon={<GlobeIcon />} onClick={onToggleLocale} className="h-topbar__lang" /> : null}
        {helpHref ? <a className="h-iconbtn" href={helpHref} aria-label={t('top.help')}><HelpIcon /></a> : null}
        {bellHref ? (
          <a className="h-iconbtn" href={bellHref} aria-label={t('top.notifications', { count: unread })} title={t('top.notifications', { count: unread })}>
            <span aria-hidden="true"><BellIcon /></span>
            {unread > 0 ? <span className="h-iconbtn__badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
          </a>
        ) : <IconButton label={t('top.notifications', { count: unread })} icon={<BellIcon />} badge={unread} />}
        {apps.length ? (
          <MenuButton label={t('top.apps')} icon={<AppsIcon />}>
            <ul className="h-menu__grid">
              {apps.map((a) => (
                <li key={a.href}><a href={a.href} {...linkProps(a)}>{t(a.labelKey)}</a></li>
              ))}
            </ul>
          </MenuButton>
        ) : null}
        <MenuButton label={t('top.profile')} icon={<span className={`h-user__avatar${avatarSrc ? ' h-user__avatar--photo' : ''}`} aria-hidden="true">{avatarSrc ? <img src={avatarSrc} alt="" width={36} height={36} decoding="async" /> : initials || <UserIcon />}</span>} className="h-menu--profile">
          <div className="h-menu__who">
            <span className="h-user__name">{userName}</span>
            <span className="h-user__id h-num">{userMeta ?? `ID ${userId}`}</span>
          </div>
          <ul className="h-menu__list">
            {profileLinks.map((l) => (
              <li key={l.href}><a href={l.href} {...linkProps(l)}>{t(l.labelKey)}</a></li>
            ))}
          </ul>
          {signOut ? <div className="h-menu__foot">{signOut}</div> : null}
        </MenuButton>
      </div>
    </header>
  );
}

/** Page frame: sidebar + top bar + content. On phones the menu folds behind a Menu button; on wide screens the
 *  sidebar can shrink to a rail of icons (remembered in this browser). */
export function AppShell({ sidebar, topbar, banner, look, children }: { sidebar: ReactNode; topbar: ReactNode; banner?: ReactNode; /** A named look for the whole frame (e.g. 'slate'); styles key off data-look. */ look?: string; children: ReactNode }) {
  const { t } = useUI();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsedState] = useState(false);
  useEffect(() => {
    try { if (window.localStorage.getItem(RAIL_KEY) === '1') setCollapsedState(true); } catch { /* storage blocked: stay expanded */ }
  }, []);
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v);
    try { window.localStorage.setItem(RAIL_KEY, v ? '1' : '0'); } catch { /* ignore */ }
  };
  return (
    <ShellCtx.Provider value={{ collapsed, setCollapsed }}>
      <div className="h-app" data-nav-open={open ? 'true' : 'false'} data-collapsed={collapsed ? 'true' : 'false'} data-look={look}>
        <a className="h-skip" href="#main">{t('nav.skip')}</a>
        <button
          type="button"
          className="h-menu-btn"
          aria-expanded={open}
          aria-controls="h-app-nav"
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">{open ? '✕' : '☰'}</span> {t(open ? 'nav.close' : 'nav.menu')}
        </button>
        <div className="h-app__nav" id="h-app-nav" onClick={(e) => { if ((e.target as HTMLElement).closest('a[href]')) setOpen(false); }}>{sidebar}</div>
        <div className="h-app__main">
          {topbar}
          {banner}
          <main className="h-app__content" id="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
    </ShellCtx.Provider>
  );
}

// The customer menu and the menu types, in a plain module (no 'use client') so server code can read the list too:
// the staff panel's Menus page and the published menu settings check entries against it.
import type { MessageKey } from '../i18n/index.ts';

export interface NavItem {
  id: string;
  /** The label from the message catalogue (client app). */
  labelKey?: MessageKey;
  /** A plain label used as-is instead of labelKey (the staff portals, which have no message keys). */
  label?: string;
  href: string;
  badge?: string;
  /** Opens in a new tab (e.g. the web terminal). */
  external?: boolean;
}
export type NavIcon = 'trading' | 'payments' | 'insights' | 'benefits' | 'support' | 'profile' | 'overview' | 'dealing' | 'reports' | 'customers' | 'system';
export interface NavGroup {
  id: string;
  labelKey?: MessageKey;
  /** A plain label used as-is instead of labelKey. */
  label?: string;
  icon: NavIcon;
  items: readonly NavItem[];
  /** A group with one page and no sub-menu (e.g. Support hub). */
  href?: string;
}

/** The Client Area sections, grouped like a broker's personal area. */
export const CLIENT_NAV: readonly NavGroup[] = [
  // Dashboard (owner, 2026-12-14): Portfolio, Last transactions, Trading accounts. Hidden while dashboard.home is off.
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: 'overview', href: '/dashboard', items: [{ id: 'dashboard', labelKey: 'nav.dashboard', href: '/dashboard' }] },
  {
    id: 'trading',
    labelKey: 'nav.trading',
    icon: 'trading',
    items: [
      { id: 'accounts', labelKey: 'nav.accounts', href: '/accounts' },
      { id: 'markets', labelKey: 'nav.markets', href: '/markets' },
      { id: 'performance', labelKey: 'nav.performance', href: '/performance' },
      { id: 'orders', labelKey: 'nav.orders', href: '/orders' },
      // Helogen's own web terminal (owner, 2026-12-08): opens in its own tab on the customer's last-used account.
      { id: 'terminal', labelKey: 'nav.terminal', href: '/terminal', external: true },
    ],
  },
  {
    id: 'payments',
    labelKey: 'nav.payments',
    icon: 'payments',
    items: [
      { id: 'deposit', labelKey: 'nav.deposit', href: '/deposit' },
      { id: 'withdraw', labelKey: 'nav.withdraw', href: '/withdraw' },
      { id: 'transfer', labelKey: 'nav.transfer', href: '/transfer' },
      { id: 'history', labelKey: 'nav.history', href: '/history' },
      { id: 'wallet', labelKey: 'nav.fundingWallet', href: '/wallet' },
      // Owner 2026-12-13: MetaMask gets its own entry under Funding wallet (hidden while the wallet.metamask flag is off).
      { id: 'metamask', labelKey: 'nav.metamaskWallet', href: '/metamask' },
    ],
  },
  {
    id: 'insights',
    labelKey: 'nav.insight',
    icon: 'insights',
    items: [
      { id: 'analytics', labelKey: 'nav.analytics', href: '/analytics' },
      { id: 'social', labelKey: 'nav.social', href: '/social' },
    ],
  },
  { id: 'benefits', labelKey: 'nav.benefits', icon: 'benefits', items: [{ id: 'referral', labelKey: 'nav.referral', href: '/referral' }] },
  { id: 'support', labelKey: 'nav.support', icon: 'support', href: '/support', items: [{ id: 'support', labelKey: 'nav.support', href: '/support' }] },
  {
    id: 'profile',
    labelKey: 'nav.profile',
    icon: 'profile',
    items: [
      { id: 'verification', labelKey: 'nav.verification', href: '/verification' },
      { id: 'security', labelKey: 'nav.security', href: '/security' },
      { id: 'settings', labelKey: 'nav.settings', href: '/settings' },
    ],
  },
];

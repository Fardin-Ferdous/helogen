'use client';
// The staff portals' frame, the same as the trader dashboard (owner, 2026-12-12; slate look 2026-12-15): the shared
// AppShell in the trader dashboard's slate look, the grouped Sidebar with the collapsible rail and the TopBar. The
// bell shows the work waiting in this person's queues and opens the Overview. The menu holds only the links this
// person may open (filtered on the server); every page, route and action still checks again itself.
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AppShell, Sidebar, TopBar, StatusPill, type NavGroup, type NavIcon } from '@helogen/ui';
import { TraderFx } from './trader-fx';
import { SoftNav } from './soft-nav';

export interface StaffNavGroup { label: string; items: { href: string; label: string }[] }

const ICONS: Record<string, NavIcon> = {
  Overview: 'overview', Money: 'payments', Trading: 'trading', Dealing: 'dealing', Reports: 'reports', Customers: 'customers', System: 'system',
};

/** The open page: an exact match, or the longest menu link the path sits under ('/' only matches itself). */
export function activeHref(path: string, hrefs: string[]): string | undefined {
  return hrefs
    .filter((h) => (h === '/' ? path === '/' : path === h || path.startsWith(`${h}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

/** A staff announcement from the Announcements page (checked on the server: plain text, own-panel link). */
export interface StaffNotice { id: string; tone: 'info' | 'pending' | 'success'; text: string; href?: string }

export function StaffShell({ groups, brand, name, roles, signOut, notices = [], todo = 0, children }: { groups: StaffNavGroup[]; brand: string; name: string; roles: string; signOut: ReactNode; notices?: StaffNotice[]; todo?: number; children: ReactNode }) {
  const path = usePathname() || '/';
  const nav: NavGroup[] = groups.map((g) => ({
    id: g.label.toLowerCase(),
    label: g.label,
    icon: ICONS[g.label] ?? 'overview',
    items: g.items.map((i) => ({ id: i.href, label: i.label, href: i.href })),
  }));
  const items = groups.flatMap((g) => g.items);
  const on = activeHref(path, items.map((i) => i.href));
  const crumb = items.find((i) => i.href === on)?.label ?? '';
  return (
    <>
      <TraderFx />
      <SoftNav />
      <AppShell
        look="slate"
        sidebar={<Sidebar groups={nav} active={on ?? ''} homeHref="/" brandName={brand} />}
        topbar={<TopBar crumb={crumb} userName={name} userId="" userMeta={roles} helpHref={null} showLocale={false} unread={todo} bellHref="/" signOut={signOut} />}
        banner={notices.length ? <>{notices.map((n) => (
          <section key={n.id} className="h-app-banner" aria-label="Announcement" role={n.tone === 'pending' ? 'alert' : 'status'}>
            <StatusPill tone={n.tone}>Announcement</StatusPill>
            <p className="h-app-banner__text">{n.text}</p>
            {n.href ? <div className="h-app-banner__actions"><a className="h-btn h-btn--secondary h-btn--md" href={n.href}>Open</a></div> : null}
          </section>
        ))}</> : undefined}
      >
        {children}
      </AppShell>
    </>
  );
}

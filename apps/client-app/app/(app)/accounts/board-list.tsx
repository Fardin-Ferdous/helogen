'use client';
// "My accounts" Real/Demo tabs, order and list/grid view, changed in the browser (owner, 2026-12-13: no page load for
// "newest to oldest" or the Real/Demo switch). My copies (flag accounts.copies) is a third tab: the customer's
// copy-trading investments. The server already rendered every account and worked out each tab's
// order; this only picks one. The address bar is updated without a reload, so a refresh or a shared link keeps the
// choice. The links still work without JavaScript (a normal page load).
import { useState, type ReactNode } from 'react';
import { MenuButton, useUI } from '@helogen/ui';

export const SORTS = ['newest', 'oldest', 'balance-high', 'balance-low', 'name'] as const;
export type Sort = (typeof SORTS)[number];
export type View = 'list' | 'grid';
export type Tab = 'real' | 'demo' | 'copies';
const TABS: readonly Tab[] = ['real', 'demo', 'copies'];

/** The address for a choice: only known values get in. `tab` is left out when the page has no tabs. */
export function boardUrl(sort: Sort, view: View, tab?: Tab | null): string {
  const p = new URLSearchParams();
  if (tab) p.set('tab', TABS.includes(tab) ? tab : 'real');
  if (sort !== 'newest') p.set('sort', sort);
  if (view !== 'list') p.set('view', view);
  const s = p.toString();
  return s ? `/accounts?${s}` : '/accounts';
}

/** The rows in the order for `sort`; an id the server did not list is never shown. */
export function ordered<T>(rows: Record<string, T>, orders: Partial<Record<Sort, string[]>>, sort: Sort): T[] {
  return (orders[sort] ?? []).filter((id) => Object.hasOwn(rows, id)).map((id) => rows[id]!);
}

const plain = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export interface TabPart { orders: Record<Sort, string[]>; empty: ReactNode; after: ReactNode }

export function BoardList({ rows, per, tabs, startTab, startSort, startView, icons }: {
  rows: Record<string, ReactNode>; per: Partial<Record<Tab, TabPart>>; tabs: { id: Tab; label: string; count: number }[] | null;
  startTab: Tab; startSort: Sort; startView: View; icons: { sort: ReactNode; chevron: ReactNode; list: ReactNode; grid: ReactNode };
}) {
  const { t } = useUI();
  const [tab, setTab] = useState<Tab>(per[startTab] ? startTab : 'real');
  const [sort, setSort] = useState<Sort>(startSort);
  const [view, setView] = useState<View>(startView);
  const withTab = tabs ? tab : null;
  const choose = (e: React.MouseEvent, next: { tab?: Tab; sort?: Sort; view?: View }) => {
    if (!plain(e)) return;
    e.preventDefault();
    const n = { tab: next.tab ?? tab, sort: next.sort ?? sort, view: next.view ?? view };
    if (!per[n.tab]) return;
    setTab(n.tab); setSort(n.sort); setView(n.view);
    window.history.replaceState(window.history.state, '', boardUrl(n.sort, n.view, tabs ? n.tab : null));
  };
  const part = per[tab];
  const list = part ? ordered(rows, part.orders, sort) : [];
  return (
    <>
      <div className="accts__bar">
        {tabs ? (
          <nav className="seg" aria-label={t('acc.kinds')}>
            {tabs.map((x) => (
              <a key={x.id} className="seg__item" href={boardUrl(sort, view, x.id)} aria-current={tab === x.id ? 'page' : undefined} onClick={(e) => choose(e, { tab: x.id })}>
                {x.label} <span className="seg__n num">{x.count}</span>
              </a>
            ))}
          </nav>
        ) : null}
        <div className="accts__tools">
          <MenuButton label={`${t('acc.sort.label')}: ${t(`acc.sort.${sort}`)}`} icon={<>{icons.sort}<span className="accts__sortlabel">{t(`acc.sort.${sort}`)}</span>{icons.chevron}</>} className="accts__sort">
            <ul className="h-menu__list">
              {SORTS.map((s) => (
                <li key={s}><a href={boardUrl(s, view, withTab)} aria-current={sort === s ? 'true' : undefined} onClick={(e) => choose(e, { sort: s })}>{t(`acc.sort.${s}`)}</a></li>
              ))}
            </ul>
          </MenuButton>
          <div className="seg seg--icons" role="group" aria-label={t('acc.view.label')}>
            {(['list', 'grid'] as const).map((v) => (
              <a key={v} className="seg__item" href={boardUrl(sort, v, withTab)} aria-label={t(v === 'list' ? 'acc.view.list' : 'acc.view.grid')} aria-current={view === v ? 'true' : undefined} onClick={(e) => choose(e, { view: v })}>
                {v === 'list' ? icons.list : icons.grid}
              </a>
            ))}
          </div>
        </div>
      </div>
      {list.length ? <div className="accts__list" data-view={view}>{list}</div> : part?.empty}
      {part?.after}
    </>
  );
}

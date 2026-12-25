// "My accounts" list view: which tab, which order, list or grid. Pure functions, no I/O.
// Every value comes from the address bar, so anything unknown falls back to a safe default.
import type { AccountView } from './service.ts';

export const BOARD_TABS = ['real', 'demo'] as const;
export const BOARD_SORTS = ['newest', 'oldest', 'balance-high', 'balance-low', 'name'] as const;
export const BOARD_VIEWS = ['list', 'grid'] as const;
export const TERMINALS = ['ask', 'web', 'desktop'] as const;

export type BoardTab = (typeof BOARD_TABS)[number];
export type BoardSort = (typeof BOARD_SORTS)[number];
export type BoardView = (typeof BOARD_VIEWS)[number];
export type Terminal = (typeof TERMINALS)[number];
export interface BoardQuery { tab: BoardTab | null; sort: BoardSort; view: BoardView }

const pick = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Reads ?tab=&sort=&view=. tab stays null when absent so the page can choose a sensible one. */
export function parseBoardQuery(q: Record<string, unknown>): BoardQuery {
  const tab = first(q.tab);
  return {
    tab: typeof tab === 'string' && (BOARD_TABS as readonly string[]).includes(tab) ? (tab as BoardTab) : null,
    sort: pick(BOARD_SORTS, first(q.sort), 'newest'),
    view: pick(BOARD_VIEWS, first(q.view), 'list'),
  };
}

export function parseTerminal(v: unknown): Terminal {
  return pick(TERMINALS, v, 'ask');
}

const label = (a: AccountView) => (a.nickname || a.type.name).toLocaleLowerCase();

/** A new sorted copy. Ties fall back to newest first, then account number, so the order never jumps. */
export function sortAccounts(list: readonly AccountView[], sort: BoardSort): AccountView[] {
  const newest = (x: AccountView, y: AccountView) => y.createdAt.getTime() - x.createdAt.getTime() || x.number.localeCompare(y.number);
  const cmp: Record<BoardSort, (x: AccountView, y: AccountView) => number> = {
    newest,
    oldest: (x, y) => -newest(x, y),
    'balance-high': (x, y) => (x.balanceMinor === y.balanceMinor ? newest(x, y) : x.balanceMinor > y.balanceMinor ? -1 : 1),
    'balance-low': (x, y) => (x.balanceMinor === y.balanceMinor ? newest(x, y) : x.balanceMinor < y.balanceMinor ? -1 : 1),
    name: (x, y) => label(x).localeCompare(label(y)) || newest(x, y),
  };
  return [...list].sort(cmp[sort]);
}

/** Active and archived accounts of one kind, each sorted. */
export function boardFor(list: readonly AccountView[], tab: BoardTab, sort: BoardSort) {
  const mine = list.filter((a) => a.kind === tab);
  return {
    active: sortAccounts(mine.filter((a) => a.status === 'active'), sort),
    archived: sortAccounts(mine.filter((a) => a.status === 'archived'), sort),
  };
}

/** Real first, unless there are no real accounts but there are demo ones. */
export function defaultTab(list: readonly AccountView[]): BoardTab {
  const live = list.filter((a) => a.status === 'active');
  return !live.some((a) => a.kind === 'real') && live.some((a) => a.kind === 'demo') ? 'demo' : 'real';
}

/** Builds a page address that keeps the other choices. Only known values ever get in. */
export function boardHref(q: BoardQuery & { tab: BoardTab }, change: Partial<BoardQuery>): string {
  const n = { ...q, ...change };
  const p = new URLSearchParams();
  p.set('tab', pick(BOARD_TABS, n.tab, 'real'));
  const sort = pick(BOARD_SORTS, n.sort, 'newest');
  const view = pick(BOARD_VIEWS, n.view, 'list');
  if (sort !== 'newest') p.set('sort', sort);
  if (view !== 'list') p.set('view', view);
  return `/accounts?${p.toString()}`;
}

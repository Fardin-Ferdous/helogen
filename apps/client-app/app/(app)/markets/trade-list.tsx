'use client';
// Markets as a trading list (owner, 2026-12-13, from his mobile "Trade" screens; flag markets.trade_list).
// Tabs: Favorites, Most traded, Top movers, Majors, Metals, Crypto, Energy. A search button, a sort chip, and one row
// per market: logo, short symbol and full name, today's chart (15-minute steps since 00:00 UTC, a dashed line at the
// day's open), the live price and the change since the day's open. Every row opens trading on that market (the Helogen
// Terminal, or MetaTrader 5 for customers who chose the desktop app). Favourites are the same list as the terminal's
// star (kept in this browser), with Edit to reorder or remove.
// Data: live prices from /api/prices (every second, paused while the tab is hidden), day data and "most traded" from
// /api/prices/day (every 60 s). A change is shown only when the day's open is known; it is never made up.
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Banner, StateView, StatusPill, SymbolIcon, useUI } from '@helogen/ui';
import { usePrices } from '@/lib/use-prices';
import { bannerFor } from '@/lib/feed-view';
import { formatBp } from '@/lib/market-board';
import { sparkPath } from '@/lib/sparks';
import { tradeLink, type TerminalChoice } from '@/lib/trade-link';
import { arrange, dayChangeBp, dayPoints, displayName, displaySymbol, isFavList, isSymbol, isTlTab, moveFav, nextSort, toggleFav, TL_TABS, type DaySeries, type TlSort, type TlTab } from '@/lib/trade-list';

interface Quote { symbol: string; name: string; category?: string; bid: string; ask: string; stale: boolean; trade?: 'open' | 'close_only' | 'paused'; demo?: boolean }

const FAV_KEY = 'ht_favs';
const TAB_KEY = 'mk_tab';

function useFavs(): [string[], (n: string[]) => void] {
  const [v, setV] = useState<string[]>([]);
  useEffect(() => {
    try { const raw = window.localStorage.getItem(FAV_KEY); if (raw) { const p: unknown = JSON.parse(raw); if (isFavList(p)) setV(p); } } catch { /* private mode */ }
  }, []);
  const set = useCallback((n: string[]) => { setV(n); try { window.localStorage.setItem(FAV_KEY, JSON.stringify(n)); } catch { /* ignore */ } }, []);
  return [v, set];
}

/** Today's saved prices per market and the most traded list, refreshed every minute while the page is visible. */
function useDay(): { day: Record<string, DaySeries>; popular: string[]; loaded: boolean } {
  const [s, setS] = useState<{ day: Record<string, DaySeries>; popular: string[]; loaded: boolean }>({ day: {}, popular: [], loaded: false });
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      if (document.hidden) { timer = setTimeout(load, 60_000); return; }
      try {
        const r = await fetch('/api/prices/day', { cache: 'no-store', credentials: 'same-origin' });
        const j = r.ok ? ((await r.json()) as { day?: Record<string, unknown>; popular?: unknown }) : null;
        if (alive && j) {
          const day: Record<string, DaySeries> = {};
          for (const [k, v] of Object.entries(j.day ?? {})) {
            const d = v as Partial<DaySeries> | null;
            if (!isSymbol(k) || !d || typeof d.digits !== 'number' || !Array.isArray(d.closes)) continue;
            day[k] = {
              digits: d.digits,
              open: typeof d.open === 'number' && Number.isFinite(d.open) && d.open > 0 ? d.open : null,
              closes: d.closes.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0).slice(-120),
            };
          }
          const popular = Array.isArray(j.popular) ? j.popular.filter(isSymbol).slice(0, 20) : [];
          setS({ day, popular, loaded: true });
        }
      } catch { if (alive) setS((p) => ({ ...p, loaded: true })); }
      if (alive) timer = setTimeout(load, 60_000);
    };
    void load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, []);
  return s;
}

/** Today's chart: a line through the saved 15-minute closes and the live price, a dashed line at the day's open. */
function DayChart({ points, open, label }: { points: number[]; open: number | null; label: string }) {
  const W = 132, H = 40, P = 3;
  const all = open !== null ? [...points, open] : points;
  const d = points.length >= 2 ? sparkPath(points, W, H, P) : null;
  if (!d) return <span className="tl-chart tl-chart--none" aria-hidden="true" />;
  // Same scale as the path for the open line (sparkPath scales to the points only, so rescale with the open included).
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const y = (v: number) => (hi === lo ? H / 2 : P + (H - P * 2) * (1 - (v - lo) / span));
  const step = (W - P * 2) / (points.length - 1);
  const path = points.map((v, i) => `${i ? 'L' : 'M'}${(P + i * step).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const last = points[points.length - 1]!;
  const trend = open === null ? (last >= points[0]! ? 'up' : 'down') : last > open ? 'up' : last < open ? 'down' : 'flat';
  return (
    <svg className={`tl-chart tl-chart--${trend}`} viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
      {open !== null ? <line className="tl-chart__open" x1={P} x2={W - P} y1={y(open)} y2={y(open)} /> : null}
      <path className="tl-chart__line" d={path} />
    </svg>
  );
}

const Svg = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const IC = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6L6 18',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  sort: 'M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3',
};

export function TradeList({ choice }: { choice: TerminalChoice }) {
  const { t } = useUI();
  const [tab, setTabState] = useState<TlTab>('favorites');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [sort, setSort] = useState<TlSort>('default');
  const [editing, setEditing] = useState(false);
  const [favs, setFavs] = useFavs();
  const { day, popular, loaded } = useDay();
  const { snap, health } = usePrices<Quote>(1_000);
  const banner = bannerFor(health);
  const quotes = useMemo(() => snap?.quotes ?? [], [snap]);

  // The last tab is remembered in this browser; a new visitor with no favourites starts on Most traded.
  useEffect(() => {
    try { const s = window.localStorage.getItem(TAB_KEY); if (isTlTab(s)) { setTabState(s); return; } } catch { /* ignore */ }
    try { const raw = window.localStorage.getItem(FAV_KEY); const p: unknown = raw ? JSON.parse(raw) : null; if (!isFavList(p) || !p.length) setTabState('most'); } catch { setTabState('most'); }
  }, []);
  const setTab = (n: TlTab) => { setTabState(n); setEditing(false); setSort('default'); try { window.localStorage.setItem(TAB_KEY, n); } catch { /* ignore */ } };

  const rows = arrange(quotes, tab, { favs, popular, day, search, sort });
  const view = health === 'loading' ? 'loading' : health === 'offline' && !quotes.length ? 'offline' : !quotes.length ? 'error' : 'ready';

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const n = TL_TABS[(i + (e.key === 'ArrowRight' ? 1 : TL_TABS.length - 1)) % TL_TABS.length]!;
    setTab(n);
    document.getElementById(`tl-tab-${n}`)?.focus();
  };

  const chip = tab === 'favorites'
    ? <span className="tl-chip">{t('tl.sort.manual')}</span>
    : tab === 'most' ? <span className="tl-chip"><Svg d={IC.down} size={14} />{t('tl.sort.volume')}</span>
    : tab === 'movers' ? <span className="tl-chip"><Svg d={IC.down} size={14} />{t('tl.sort.change')}</span>
    : <button type="button" className="tl-chip tl-chip--btn" onClick={() => setSort(nextSort(sort))} aria-label={t('tl.sort.next')}><Svg d={IC.sort} size={14} />{t(`tl.sort.${sort}`)}</button>;

  const row = (q: Quote, i: number) => {
    const d = day[q.symbol];
    const bp = q.stale ? null : dayChangeBp(q.bid, d);
    const fav = favs.includes(q.symbol);
    const link = tradeLink(q.symbol, choice);
    const short = displaySymbol(q.symbol, q.category);
    const body = (
      <>
        <SymbolIcon symbol={q.symbol} size={40} />
        <span className="tl-row__name">
          <span className="tl-row__sym">
            <strong>{short}</strong>
            {q.demo ? <StatusPill tone="neutral">{t('mkt.tag.demo')}</StatusPill> : null}
            {q.stale && !banner ? <StatusPill tone="pending">{t('mkt.tag.delayed')}</StatusPill> : null}
            {!snap?.tradingPaused && q.trade === 'close_only' ? <StatusPill tone="pending">{t('mkt.tag.closeOnly')}</StatusPill> : null}
            {!snap?.tradingPaused && q.trade === 'paused' ? <StatusPill tone="error">{t('mkt.tag.paused')}</StatusPill> : null}
          </span>
          <span className="tl-row__full">{displayName(q.name)}</span>
        </span>
        {editing && tab === 'favorites' ? null : <DayChart points={dayPoints(q.bid, d)} open={d?.open ?? null} label={t('tl.chartOf', { symbol: short })} />}
        <span className="tl-row__price">
          <strong className={`num${q.stale ? ' mkt-stale' : ''}`}>{q.bid}</strong>
          <span className={`num tl-row__chg ${bp === null || bp === 0 ? '' : bp > 0 ? 'mkb-pos' : 'mkb-neg'}`}>
            {bp !== null && bp !== 0 ? <span aria-hidden="true">{bp > 0 ? '↑ ' : '↓ '}</span> : null}{formatBp(bp)}
          </span>
        </span>
      </>
    );
    return (
      <li key={q.symbol} className="tl-row">
        {link
          ? <a className="tl-row__main" href={link.href} target="_blank" rel={link.external ? 'noopener noreferrer' : 'noopener'} title={t('mkt.tradeOn', { symbol: short })}>{body}</a>
          : <span className="tl-row__main">{body}</span>}
        {editing && tab === 'favorites' ? (
          <span className="tl-row__edit">
            <button type="button" className="tl-icon" disabled={i === 0} onClick={() => setFavs(moveFav(favs, q.symbol, -1))} aria-label={t('tl.moveUp', { symbol: short })}><Svg d={IC.up} size={16} /></button>
            <button type="button" className="tl-icon" disabled={i === rows.length - 1} onClick={() => setFavs(moveFav(favs, q.symbol, 1))} aria-label={t('tl.moveDown', { symbol: short })}><Svg d={IC.down} size={16} /></button>
            <button type="button" className="tl-icon" onClick={() => setFavs(toggleFav(favs, q.symbol))} aria-label={t('ht.fav.remove', { symbol: short })}><Svg d={IC.close} size={16} /></button>
          </span>
        ) : (
          <button type="button" className={`tl-star${fav ? ' is-on' : ''}`} aria-pressed={fav} onClick={() => setFavs(toggleFav(favs, q.symbol))}
            aria-label={t(fav ? 'ht.fav.remove' : 'ht.fav.add', { symbol: short })}><Svg d={IC.star} size={16} /></button>
        )}
      </li>
    );
  };

  const empty = tab === 'favorites' && !search
    ? { title: t('tl.empty.favTitle'), text: t('tl.empty.favText') }
    : tab === 'most' && !search ? { title: t('tl.empty.mostTitle'), text: t('tl.empty.mostText') }
    : tab === 'movers' && !search ? { title: t('tl.empty.moversTitle'), text: t('tl.empty.moversText') }
    : { title: t('tl.empty.noMatch'), text: t('tl.empty.noMatchText') };

  return (
    <div className={`tl stack${editing && tab === 'favorites' ? ' tl--editing' : ''}`} data-feed-status={health} data-trading={snap?.tradingPaused ? 'paused' : 'open'}>
      {snap?.tradingPaused ? <Banner tone="pending" title={t('mkt.paused.title')}>{t('mkt.paused.text')}</Banner> : null}
      {banner === 'stale' ? <Banner tone="pending" title={t('mkt.stale.title')}>{t('mkt.stale.text')}</Banner> : null}
      {banner === 'down' ? <Banner tone="error" title={t('mkt.down.title')}>{t('mkt.stale.text')}</Banner> : null}
      {banner === 'offline' ? <Banner tone="pending" title={t('mkt.offline.title')}>{t('mkt.offline.text')}</Banner> : null}

      <div className="tl-bar">
        <div className="tl-tabs" role="tablist" aria-label={t('mkt.title')}>
          {TL_TABS.map((k, i) => (
            <button key={k} id={`tl-tab-${k}`} type="button" role="tab" className="tl-tab" aria-selected={!search && tab === k} tabIndex={tab === k ? 0 : -1}
              aria-controls="tl-panel" onClick={() => { setSearch(''); setSearching(false); setTab(k); }} onKeyDown={(e) => onTabKey(e, i)}>{t(`tl.tab.${k}`)}</button>
          ))}
        </div>
        {searching ? (
          <div className="tl-search">
            <Svg d={IC.search} size={16} />
            <input type="search" className="tl-search__input" value={search} maxLength={40} autoFocus
              onChange={(e) => setSearch(e.target.value)} placeholder={t('tl.search')} aria-label={t('tl.search')}
              onKeyDown={(e) => { if (e.key === 'Escape') { setSearch(''); setSearching(false); } }}
              onBlur={() => { if (!search) setSearching(false); }} />
            <button type="button" className="tl-search__x" onClick={() => { setSearch(''); setSearching(false); }} aria-label={t('tl.searchClose')}><Svg d={IC.close} size={14} /></button>
          </div>
        ) : <button type="button" className="tl-icon tl-icon--search" onClick={() => setSearching(true)} aria-label={t('tl.search')}><Svg d={IC.search} size={20} /></button>}
      </div>

      <div className="tl-tools">
        {search ? null : chip}
        {tab === 'favorites' && favs.length ? (
          <button type="button" className="tl-chip tl-chip--btn" aria-pressed={editing} onClick={() => setEditing(!editing)}>
            {editing ? t('tl.done') : <>{t('tl.edit')}<Svg d={IC.edit} size={14} /></>}
          </button>
        ) : null}
        {searching && search ? <span className="small tl-count">{t('mkt.count', { count: String(rows.length) })}</span> : null}
      </div>

      <div id="tl-panel" role="tabpanel" aria-labelledby={`tl-tab-${tab}`}>
        {view === 'loading' || (tab !== 'favorites' && !loaded && (tab === 'most' || tab === 'movers')) ? <StateView state="loading" skeletonRows={6} />
          : view === 'offline' ? <StateView state="offline" title={t('mkt.offline.title')} message={t('mkt.offline.text')} />
          : view === 'error' ? <StateView state="error" title={t('mkt.down.title')} message={t('mkt.stale.text')} />
          : !rows.length ? <StateView state="empty" title={empty.title} message={empty.text} />
          : <ol className="tl-list">{rows.map(row)}</ol>}
      </div>
      <p className="small tl-note">{snap?.demoFeed ? t('mkt.demoNote') : t('mkt.liveNote')} {t('tl.note')} {t('mkt.clickNote')}</p>
    </div>
  );
}

'use client';
// Markets page (owner, 2026-12-13). A filter at the top (All, Forex, Crypto, Metals, Energy) for everything below.
// One section per market, in order Forex, Crypto, Metals, Energy, each with three bank-card style cards: current
// prices, the biggest moves since the page opened (up or down) and the lowest spreads; "See more" shows every market
// of that kind. Below: the live price table with a small real-time chart per market (the last hour of real
// one-minute closes from /api/prices/sparks, refreshed every 20 s; the current minute moves with the market). Every market row opens trading: the Helogen Terminal on that
// market, or MetaTrader 5 for customers who chose the desktop app (lib/trade-link.ts).
// Prices: the signed-in /api/prices feed, polled every second and paused while the tab is hidden. One symbol with an old
// price is tagged on its row; a banner only for a lasting whole-feed problem (lib/feed-view.ts). "Change" counts from
// the first price this page saw (the feed has no daily open).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Banner, DataTable, StatusPill, SymbolIcon, useUI, type Column } from '@helogen/ui';
import { usePrices } from '@/lib/use-prices';
import { bannerFor } from '@/lib/feed-view';
import { changeBp, filterQuotes, formatBp, formatPpm, groupCards, GROUPS, type Group, type Pick } from '@/lib/market-board';
import { sparkPath, sparkTrend } from '@/lib/sparks';
import { tradeLink, type TerminalChoice } from '@/lib/trade-link';

interface Quote { symbol: string; name: string; category?: string; bid: string; ask: string; spread: string; direction: 'up' | 'down' | 'flat'; stale: boolean; trade?: 'open' | 'close_only' | 'paused'; demo?: boolean }
type Price = { bid: string; ask: string };
type Filter = 'all' | Group;
const FILTERS: readonly Filter[] = ['all', ...GROUPS];

/** Real one-minute closes per market, refreshed every 20 s while the page is visible. */
function useSparks(): Record<string, number[]> {
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      if (document.hidden) { timer = setTimeout(load, 20_000); return; }
      try {
        const r = await fetch('/api/prices/sparks', { cache: 'no-store', credentials: 'same-origin' });
        const j = r.ok ? ((await r.json()) as { sparks?: Record<string, unknown> }) : null;
        if (alive && j?.sparks && typeof j.sparks === 'object') {
          const clean: Record<string, number[]> = {};
          for (const [k, v] of Object.entries(j.sparks)) if (/^[A-Z0-9.]{3,16}$/.test(k) && Array.isArray(v)) clean[k] = v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).slice(-60);
          setSparks(clean);
        }
      } catch { /* the charts are a bonus: prices still show */ }
      if (alive) timer = setTimeout(load, 20_000);
    };
    void load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, []);
  return sparks;
}

/** The small chart: the last hour of real one-minute closes (whole price points), green up, red down. */
function Spark({ points, label }: { points: number[] | undefined; label: string }) {
  const d = points && points.length >= 2 ? sparkPath(points, 96, 28) : null;
  if (!d || !points) return <span className="mkb-spark mkb-spark--none" aria-hidden="true">—</span>;
  const trend = sparkTrend(points);
  return (
    <svg className={`mkb-spark mkb-spark--${trend}`} viewBox="0 0 96 28" width="96" height="28" role="img" aria-label={label}>
      <path d={`${d}L94 28L2 28Z`} className="mkb-spark__fill" />
      <path d={d} className="mkb-spark__line" />
    </svg>
  );
}

export function MarketBoard({ choice }: { choice: TerminalChoice }) {
  const { t } = useUI();
  const [filter, setFilter] = useState<Filter>('all');
  const [more, setMore] = useState<Record<string, boolean>>({});
  const first = useRef(new Map<string, Price>());
  const { snap, health } = usePrices<Quote>(1_000, (s) => {
    for (const q of s.quotes) if (!q.stale && !first.current.has(q.symbol)) first.current.set(q.symbol, { bid: q.bid, ask: q.ask });
  });
  const sparks = useSparks();
  const view = health;
  const banner = bannerFor(health);
  const quotes = snap?.quotes ?? [];

  // A market's name as a link that opens trading on it (new tab, so the dashboard stays).
  const trade = (symbol: string, inner: ReactNode, cls: string) => {
    const l = tradeLink(symbol, choice);
    if (!l) return <span className={cls}>{inner}</span>;
    return <a className={`${cls} mkb-trade`} href={l.href} target="_blank" rel={l.external ? 'noopener noreferrer' : 'noopener'} title={t('mkt.tradeOn', { symbol })}>{inner}</a>;
  };

  const arrow = (q: Quote) => (q.direction === 'up' ? <span className="mkt-up">▲ <span className="sr-only">{t('mkt.up')}</span></span> : q.direction === 'down' ? <span className="mkt-down">▼ <span className="sr-only">{t('mkt.down')}</span></span> : null);
  const tags = (q: Quote) => (
    <>
      {q.demo ? <> <StatusPill tone="neutral">{t('mkt.tag.demo')}</StatusPill></> : null}
      {q.stale && !banner ? <> <StatusPill tone="pending">{t('mkt.tag.delayed')}</StatusPill></> : null}
      {!snap?.tradingPaused && q.trade === 'close_only' ? <> <StatusPill tone="pending">{t('mkt.tag.closeOnly')}</StatusPill></> : null}
      {!snap?.tradingPaused && q.trade === 'paused' ? <> <StatusPill tone="error">{t('mkt.tag.paused')}</StatusPill></> : null}
    </>
  );
  const change = (q: Quote) => {
    const base = first.current.get(q.symbol);
    const bp = base && !q.stale ? changeBp(base, q) : null;
    return <span className={bp === null || bp === 0 ? undefined : bp > 0 ? 'mkb-pos' : 'mkb-neg'}>{formatBp(bp)}</span>;
  };
  const columns: Column<Quote>[] = [
    { key: 'symbol', header: t('mkt.symbol'), cell: (q) => trade(q.symbol, <><SymbolIcon symbol={q.symbol} size={36} /><span className="mkb-name"><span className="mkb-name__top"><strong>{q.symbol}</strong> {arrow(q)}{tags(q)}</span><span className="mkb-sub">{q.name}</span></span></>, 'mkt-sym') },
    { key: 'chart', header: t('mkt.chart'), cell: (q) => <Spark points={sparks[q.symbol]} label={t('mkt.chartOf', { symbol: q.symbol })} /> },
    // Owner 2026-12-13: no Sell / Buy / Change / Spread columns; one highlighted price per row, like a wallet card.
    { key: 'price', header: t('mkt.price'), cell: (q) => <span className="mkb-price"><strong className={q.stale ? 'mkt-stale' : undefined}>{q.bid}</strong>{change(q)}</span>, numeric: true, align: 'end' },
  ];
  const baseState = view === 'loading' ? 'loading' : view === 'offline' && !quotes.length ? 'offline' : !quotes.length ? 'empty' : banner ? 'partial' : 'success';
  const allDemo = snap?.demoFeed || (!!quotes.length && quotes.every((q) => q.demo));
  const rows = filterQuotes(quotes, filter, '');

  // One bank-card style card: chip, a clear title pill, the rows (each opens trading), and a soft "See more".
  const card = (title: string, kind: 'prices' | 'moves' | 'tight', list: ReactNode[], key: string, total: number) => (
    <article className={`mkg-card mkg-card--${kind}`} data-open={more[key] ? 'true' : undefined}>
      <div className="mkg-card__top">
        <span className="mkg-card__chip" aria-hidden="true" />
        <h3 className="mkg-card__title"><span>{title}</span></h3>
        <svg className="mkg-card__wave" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M8.5 7.5a6.5 6.5 0 0 1 0 9M12 5a10 10 0 0 1 0 14M15.5 2.5a13.5 13.5 0 0 1 0 19" /></svg>
      </div>
      <div className="mkg-card__plate">
        {view === 'loading' ? <p className="small mkb-wait">{'…'}</p> : list.length ? <ol className="mkb-list">{list}</ol> : <p className="small mkb-wait">{t('mkt.card.wait')}</p>}
      </div>
      {total > 4 ? (
        <button type="button" className="mkg-card__more" aria-expanded={!!more[key]} onClick={() => setMore((m) => ({ ...m, [key]: !m[key] }))}>
          {more[key] ? t('mkt.seeLess') : t('mkt.seeMore', { count: String(total) })}
        </button>
      ) : <span className="mkg-card__brand" aria-hidden="true"><i /><i /></span>}
    </article>
  );
  const row = (symbol: string, value: ReactNode, cls = '') => (
    <li key={symbol}>{trade(symbol, <><SymbolIcon symbol={symbol} size={26} /><span className="mkb-list__sym">{symbol}</span><span className={`num mkb-list__val ${cls}`}>{value}</span></>, 'mkb-row')}</li>
  );
  const move = (p: Pick) => row(p.symbol, <>{p.bp > 0 ? '▲ ' : p.bp < 0 ? '▼ ' : ''}{formatBp(p.bp)}</>, p.bp > 0 ? 'mkb-pos' : p.bp < 0 ? 'mkb-neg' : '');
  const groups = GROUPS.filter((g) => (filter === 'all' || filter === g) && (view === 'loading' || quotes.some((q) => q.category === g)));
  const section = (g: Group) => {
    const all = groupCards(quotes, first.current, g, 99);
    const cut = <T,>(list: T[], key: string) => (more[key] ? list : list.slice(0, 4));
    return (
      <section key={g} className="mkg" aria-labelledby={`mkg-${g}`}>
        <h2 id={`mkg-${g}`} className="mkg__title">{t(`mkt.sec.${g}`)}</h2>
        <div className="mkg__cards">
          {card(t('mkt.card.prices'), 'prices', cut(all.prices, `${g}-p`).map((q) => row(q.symbol, q.stale ? <span className="mkt-stale">{q.bid}</span> : q.bid)), `${g}-p`, all.prices.length)}
          {card(t('mkt.card.moves'), 'moves', cut(all.moves, `${g}-m`).map(move), `${g}-m`, all.moves.length)}
          {card(t('mkt.card.tight'), 'tight', cut(all.tight, `${g}-t`).map((p) => row(p.symbol, formatPpm(p.bp))), `${g}-t`, all.tight.length)}
        </div>
      </section>
    );
  };
  const filterIcon = <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" /></svg>;

  return (
    <div className="stack" data-feed-status={view} data-trading={snap?.tradingPaused ? 'paused' : 'open'}>
      {snap?.tradingPaused ? <Banner tone="pending" title={t('mkt.paused.title')}>{t('mkt.paused.text')}</Banner> : null}
      {banner === 'stale' ? <Banner tone="pending" title={t('mkt.stale.title')}>{t('mkt.stale.text')}</Banner> : null}
      {banner === 'down' ? <Banner tone="error" title={t('mkt.down.title')}>{t('mkt.stale.text')}</Banner> : null}
      {banner === 'offline' ? <Banner tone="pending" title={t('mkt.offline.title')}>{t('mkt.offline.text')}</Banner> : null}
      <div className="mkb-filter" role="group" aria-label={t('mkt.filter')}>
        <span className="mkb-filter__icon">{filterIcon}<span>{t('mkt.filterBy')}</span></span>
        {FILTERS.map((f) => (
          <button key={f} type="button" className="mkb-filter__chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t(f === 'all' ? 'mkt.all' : (`mkt.cat.${f}` as 'mkt.all'))}
          </button>
        ))}
        <span className="mkb-count small">{t('mkt.count', { count: String(rows.length) })}</span>
      </div>
      {groups.map(section)}
      <section className="mkb-board" aria-label={t('mkt.title')}>
        <DataTable caption={t('mkt.title')} columns={columns} rows={rows} rowKey={(q) => q.symbol}
          state={quotes.length > 0 && rows.length === 0 ? 'empty' : baseState}
          emptyTitle={t('mkt.down.title')} emptyText={t('mkt.stale.text')} />
      </section>
      <p className="small">{allDemo ? t('mkt.demoNote') : t('mkt.liveNote')} {t('mkt.changeNote')} {t('mkt.clickNote')}</p>
    </div>
  );
}

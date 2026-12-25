'use client';
// Instrument tabs (owner's screenshots 2026-12-13): pair icons that overlap (base in front, quote behind), short names
// such as ETH, ETH/BTC, BTC/USDT, EUR/USD, market-status bars, a white underline under the open tab, a close button on
// hover, and the yellow + that opens the INSTRUMENTS dropdown (search, a category list, Symbol | Description rows with
// drag handles, status and a favourite star).
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { CoinIcon, SymbolIcon, useUI, type MessageKey } from '@helogen/ui';
import { Icon, I, StatusBars } from './icons';
import { Pop } from './pop';
import type { Quote } from './side-panels';
import { splitSymbol, symbolLabel, filterGroup, GROUPS, type DayData, type Group } from '@/lib/terminal/symbols';

export { splitSymbol, symbolLabel } from '@/lib/terminal/symbols';
const FIAT = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'SGD', 'HKD', 'ZAR', 'TRY', 'MXN', 'NOK', 'SEK', 'PLN', 'CNH']);

/** Icon: the reference shows two overlapping icons for crypto crosses (ETH with a small BTC). */
export function PairIcon({ symbol, category, size }: { symbol: string; category?: string; size: number }) {
  const p = splitSymbol(symbol);
  if (category === 'crypto' && p && !FIAT.has(p.quote)) {
    return (
      <span className="tm-pairicon" style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
        <CoinIcon coin={p.quote} size={Math.round(size * 0.72)} className="tm-pairicon__q" />
        <CoinIcon coin={p.base} size={Math.round(size * 0.72)} className="tm-pairicon__b" />
      </span>
    );
  }
  return <SymbolIcon symbol={symbol} size={size} />;
}

function useDay(on: boolean): DayData | null {
  const [d, setD] = useState<DayData | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void (async () => {
      try {
        const r = await fetch('/api/prices/day', { cache: 'no-store', credentials: 'same-origin' });
        if (!r.ok) return;
        const j = (await r.json()) as Partial<DayData>;
        if (live) setD({ day: j.day ?? {}, popular: Array.isArray(j.popular) ? j.popular : [] });
      } catch { /* the lists that need it show their empty state */ }
    })();
    return () => { live = false; };
  }, [on]);
  return d;
}

function InstrumentsMenu({ quotes, favs, onFavs, onPick, statusOf, close }: {
  quotes: readonly Quote[]; favs: readonly string[]; onFavs: (v: string[]) => void; onPick: (s: string) => void;
  statusOf: (s: string) => 'open' | 'closed' | 'unknown'; close: () => void;
}) {
  const { t } = useUI();
  const [group, setGroup] = useState<Group>('favorites');
  const [q, setQ] = useState('');
  const [drag, setDrag] = useState<string | null>(null);
  const day = useDay(group === 'mostTraded' || group === 'topMovers');
  const k = q.trim().toLowerCase();
  const list = useMemo(() => (k ? quotes.filter((x) => `${x.symbol} ${symbolLabel(x.symbol, x.category)} ${x.name}`.toLowerCase().includes(k)) : filterGroup(group, quotes, favs, day)), [k, group, quotes, favs, day]);
  const fav = (s: string) => onFavs(favs.includes(s) ? favs.filter((x) => x !== s) : [...favs, s]);
  const canDrag = group === 'favorites' && !k;
  const drop = (e: DragEvent, target: string) => {
    e.preventDefault();
    if (!drag || drag === target) return;
    const next = favs.filter((x) => x !== drag);
    next.splice(next.indexOf(target), 0, drag);
    onFavs(next); setDrag(null);
  };
  const word = (st: 'open' | 'closed' | 'unknown') => t(st === 'open' ? 'tm.status.open' : st === 'closed' ? 'tm.status.closed' : 'tm.status.unknown');
  return (
    <div className="tm-ins">
      <p className="tm-menu__title">{t('ht.instruments')}</p>
      <div className="tm-ins__bar">
        <label className="tm-search"><Icon d={I.search} size={18} />
          <input type="search" placeholder={t('tm.search')} aria-label={t('tm.search')} value={q} maxLength={20} onChange={(e) => setQ(e.target.value.slice(0, 20))} /></label>
        <Pop label={t('tm.grp.label')} btnClass="tm-select tm-ins__grp" className="tm-pop--grp" trigger={<><span>{t(`tm.grp.${group}` as MessageKey)}</span><Icon d={I.chevDown} size={16} /></>}>
          {(c) => GROUPS.map((g) => (
            <button key={g} type="button" role="menuitemradio" aria-checked={group === g} className={`tm-menu__item${group === g ? ' is-on' : ''}`} onClick={() => { setGroup(g); setQ(''); c(); }}>{t(`tm.grp.${g}` as MessageKey)}</button>
          ))}
        </Pop>
      </div>
      <div className="tm-ins__head"><span>{t('ht.col.symbol')}</span><span>{t('tm.col.desc')}</span></div>
      <ul className="tm-ins__list">
        {list.map((x) => {
          const st = statusOf(x.symbol);
          const on = favs.includes(x.symbol);
          return (
            <li key={x.symbol} className={`tm-ins__row${drag === x.symbol ? ' is-drag' : ''}`} draggable={canDrag} onDragStart={() => setDrag(x.symbol)} onDragEnd={() => setDrag(null)}
              onDragOver={(e) => { if (canDrag) e.preventDefault(); }} onDrop={(e) => drop(e, x.symbol)}>
              <span className={`tm-ins__grip${canDrag ? '' : ' is-off'}`} aria-hidden="true">⋮⋮</span>
              <button type="button" className="tm-ins__pick" onClick={() => { onPick(x.symbol); close(); }} title={x.name}>
                <PairIcon symbol={x.symbol} category={x.category} size={22} />
                <b>{symbolLabel(x.symbol, x.category)}</b>
                <span className="tm-ins__desc">{x.name}</span>
              </button>
              {st === 'closed' ? <span className="tm-ins__st" role="img" aria-label={word(st)} title={word(st)}><Icon d={I.ban} size={16} /></span> : <StatusBars state={st} label={word(st)} />}
              <button type="button" className={`tm-star${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={t(on ? 'ht.fav.remove' : 'ht.fav.add', { symbol: x.symbol })} onClick={() => fav(x.symbol)}><Icon d={I.star} size={18} /></button>
            </li>
          );
        })}
      </ul>
      {!list.length ? <p className="tm-none">{k ? t('ht.noMatch') : group === 'favorites' ? t('ht.noFav') : group === 'mostTraded' || group === 'topMovers' ? t(day ? 'tm.grp.noData' : 'ht.chartWait') : t('ht.noMatch')}</p> : null}
    </div>
  );
}

export function InstrumentTabs({ tabs, symbol, quotes, favs, onFavs, statusOf, onPick, onClose }: {
  tabs: readonly string[]; symbol: string; quotes: readonly Quote[]; favs: readonly string[]; onFavs: (v: string[]) => void;
  statusOf: (s: string) => 'open' | 'closed' | 'unknown'; onPick: (s: string) => void; onClose: (s: string) => void;
}) {
  const { t } = useUI();
  const cat = (s: string) => quotes.find((q) => q.symbol === s)?.category;
  const word = (st: 'open' | 'closed' | 'unknown') => t(st === 'open' ? 'tm.status.open' : st === 'closed' ? 'tm.status.closed' : 'tm.status.unknown');
  return (
    <nav className="tm-tabs" aria-label={t('ht.instruments')}>
      {tabs.map((s) => {
        const st = statusOf(s);
        return (
          <span key={s} className={`tm-tab${s === symbol ? ' is-on' : ''}`}>
            <button type="button" className="tm-tab__btn" onClick={() => onPick(s)} aria-current={s === symbol ? 'true' : undefined} title={quotes.find((q) => q.symbol === s)?.name ?? s}>
              <PairIcon symbol={s} category={cat(s)} size={26} /><span>{symbolLabel(s, cat(s))}</span><StatusBars state={st} label={word(st)} />
            </button>
            {tabs.length > 1 ? (
              <button type="button" className="tm-tab__x" aria-label={t('ht.tab.close', { symbol: s })} title={t('ht.tab.close', { symbol: s })} onClick={() => onClose(s)}><Icon d={I.close} size={12} /></button>
            ) : null}
          </span>
        );
      })}
      <Pop label={t('ht.tab.add')} btnClass="tm-tabs__add" className="tm-pop--ins" title={t('ht.tab.add')} trigger={<Icon d={I.plus} size={20} stroke={2} />}>
        {(close) => <InstrumentsMenu quotes={quotes} favs={favs} onFavs={onFavs} onPick={onPick} statusOf={statusOf} close={close} />}
      </Pop>
    </nav>
  );
}

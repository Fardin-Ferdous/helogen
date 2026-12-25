'use client';
// Contract specifications table: market tabs (Forex first), account-type tabs and a search, all changed in the browser
// with no page load. The terms come from the server (Admin CMS values); the spread column is the live spread from
// /api/prices, refreshed every 2 seconds while the tab is visible, and shows "—" when no live price is there.
import { MarketLink } from '../market-link';
import type { TerminalChoice } from '../../../lib/trade-link';
import { useEffect, useMemo, useState } from 'react';
import { DataTable, SymbolIcon, TextField, StatusPill, useUI, type Column } from '@helogen/ui';
import type { SpecRowView, SpecTypeView, SpecMarket } from '@/lib/specs';

const MARKET_KEY: Record<SpecMarket, string> = { forex: 'cs.m.forex', metals: 'cs.m.metals', energy: 'cs.m.energy', crypto: 'cs.m.crypto', indices: 'cs.m.indices', stocks: 'cs.m.stocks' };

/** The leverage a symbol really gets on an account type: the lower of the two caps. */
export function effectiveLeverage(symbolMax: number, typeMax: number): number {
  return Math.max(1, Math.min(symbolMax, typeMax));
}
/** Margin as a share of the position: 1 / leverage, as a percent with up to 2 decimals. */
export function marginPercent(leverage: number): string {
  return `${Number((100 / Math.max(1, leverage)).toFixed(2))}%`;
}
/** Rows of one market whose symbol or name contains the search (case ignored). */
export function filterRows(rows: readonly SpecRowView[], market: SpecMarket, search: string): SpecRowView[] {
  const s = search.trim().toLowerCase().slice(0, 40);
  return rows.filter((r) => r.market === market && (!s || r.symbol.toLowerCase().includes(s) || r.name.toLowerCase().includes(s)));
}

export function SpecsTable({ rows, types, markets, startMarket, choice }: { choice: TerminalChoice; rows: SpecRowView[]; types: SpecTypeView[]; markets: SpecMarket[]; startMarket: SpecMarket }) {
  const { t } = useUI();
  const [market, setMarket] = useState<SpecMarket>(startMarket);
  const [typeId, setTypeId] = useState<string>(types[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const [spreads, setSpreads] = useState<Record<string, string>>({});
  const type = types.find((x) => x.id === typeId) ?? types[0];

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      timer = null;
      if (document.hidden) return;
      try {
        const r = await fetch('/api/prices', { cache: 'no-store', credentials: 'same-origin' });
        if (r.ok) {
          const s = (await r.json()) as { quotes?: { symbol: string; spread: string; stale: boolean }[] };
          if (alive) setSpreads(Object.fromEntries((s.quotes ?? []).filter((q) => !q.stale).map((q) => [q.symbol, q.spread])));
        }
      } catch { /* keep the last spreads; the column says "—" for symbols without one */ }
      finally { if (alive && !timer) timer = setTimeout(load, 2_000); }
    };
    const onVis = () => { if (!document.hidden && !timer) void load(); };
    void load();
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  const shown = useMemo(() => filterRows(rows, market, search), [rows, market, search]);
  const lev = (r: SpecRowView) => effectiveLeverage(r.maxLeverage, type?.maxLeverage ?? r.maxLeverage);
  const columns: Column<SpecRowView>[] = [
    { key: 'symbol', header: t('cs.col.symbol'), cell: (r) => <span className="mkt-sym" title={r.name}><SymbolIcon symbol={r.symbol} /><span><MarketLink symbol={r.symbol} choice={choice} title={t('mkt.tradeOn', { symbol: r.symbol })}><strong>{r.symbol}</strong></MarketLink> <span className="small">{r.name}</span>{r.trade !== 'open' ? <> <StatusPill tone={r.trade === 'paused' ? 'error' : 'pending'}>{t(r.trade === 'paused' ? 'mkt.tag.paused' : 'mkt.tag.closeOnly')}</StatusPill></> : null}</span></span> },
    { key: 'spread', header: t('cs.col.spread'), cell: (r) => spreads[r.symbol] ?? '—', numeric: true, align: 'end' },
    { key: 'contract', header: t('cs.col.contract'), cell: (r) => r.contractSize.toLocaleString('en-US'), numeric: true, align: 'end' },
    { key: 'lots', header: t('cs.col.lots'), cell: (r) => `${r.minLot} – ${r.maxLot}`, numeric: true, align: 'end' },
    { key: 'step', header: t('cs.col.step'), cell: (r) => r.stepLot, numeric: true, align: 'end' },
    { key: 'leverage', header: t('cs.col.leverage'), cell: (r) => `1:${lev(r)}`, numeric: true, align: 'end' },
    { key: 'margin', header: t('cs.col.margin'), cell: (r) => marginPercent(lev(r)), numeric: true, align: 'end' },
    { key: 'swapLong', header: t('cs.col.swapLong'), cell: (r) => (r.swapLong === null ? t('cs.noSwap') : `${r.swapLong}%`), numeric: true, align: 'end' },
    { key: 'swapShort', header: t('cs.col.swapShort'), cell: (r) => (r.swapShort === null ? t('cs.noSwap') : `${r.swapShort}%`), numeric: true, align: 'end' },
    { key: 'hours', header: t('cs.col.hours'), cell: (r) => <span className="small">{r.hours}</span> },
  ];

  return (
    <div className="stack">
      <nav className="seg" aria-label={t('cs.markets')}>
        {markets.map((m) => (
          <a key={m} className="seg__item" href={`/contract-specifications?market=${m}`} aria-current={market === m ? 'page' : undefined}
            onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setMarket(m); window.history.replaceState(window.history.state, '', `/contract-specifications?market=${m}`); }}>{t(MARKET_KEY[m] as never)}</a>
        ))}
      </nav>
      {types.length > 1 ? (
        <div className="seg" role="group" aria-label={t('cs.types')}>
          {types.map((x) => (
            <button key={x.id} type="button" className="seg__item" aria-pressed={typeId === x.id} aria-current={typeId === x.id ? 'true' : undefined} onClick={() => setTypeId(x.id)}>{x.name}</button>
          ))}
        </div>
      ) : null}
      <TextField label={t('cs.search')} value={search} maxLength={40} autoComplete="off" onChange={(e) => setSearch(e.target.value)} />
      <DataTable caption={t('cs.title')} columns={columns} rows={shown} rowKey={(r) => r.symbol} state={shown.length ? 'success' : 'empty'} emptyTitle={t('cs.empty')} emptyText={t('cs.emptyText')} />
      <ul className="small stack">
        <li>{t('cs.note.spread')}</li>
        <li>{t('cs.note.swap')}</li>
        <li>{t('cs.note.hours')}</li>
        <li>{t('cs.note.margin')}</li>
      </ul>
    </div>
  );
}

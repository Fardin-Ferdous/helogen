'use client';
// Panels opened from the global left sidebar: instruments (search, favourites, live bid/ask), economic calendar,
// price alerts, market details with trading hours, and chart settings.
import { useState, type ReactNode } from 'react';
import { SymbolIcon, useUI, type MessageKey } from '@helogen/ui';
import { windowsLabel, type MarketHours } from '@helogen/trading/hours';
import { IMPACTS, type ChartSettings, type PriceAlert } from '@/lib/terminal/config';
import { Icon, I } from './icons';

export interface Quote { symbol: string; name: string; bid: string; ask: string; stale: boolean; ts?: number; trade?: 'open' | 'close_only' | 'paused'; digits?: number; category?: string }
export interface CalEvent { id: string; time: string; country: string; currency: string; title: string; importance: 'high' | 'medium' | 'low'; actual: string | null; forecast: string | null; previous: string | null }

function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useUI();
  return (
    <section className="tm-panel" aria-label={title}>
      <div className="tm-panel__head"><h2>{title}</h2>
        <button type="button" className="tm-ib" aria-label={t('tm.panel.close', { name: title })} title={t('tm.panel.close', { name: title })} onClick={onClose}><Icon d={I.close} size={18} /></button></div>
      {children}
    </section>
  );
}

/* ---------------- instruments ---------------- */
export function InstrumentsPanel({ quotes, symbol, favs, onFav, onPick, dirOf, onClose }: {
  quotes: readonly Quote[]; symbol: string; favs: readonly string[]; onFav: (s: string) => void; onPick: (s: string) => void;
  dirOf: (s: string) => 'up' | 'down' | null; onClose: () => void;
}) {
  const { t } = useUI();
  const [mode, setMode] = useState<'all' | 'fav'>('all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = quotes.filter((x) => (mode === 'fav' ? favs.includes(x.symbol) : true)).filter((x) => !q || `${x.symbol} ${x.name}`.toLowerCase().includes(q));
  return (
    <Panel title={t('ht.instruments')} onClose={onClose}>
      <label className="tm-search"><Icon d={I.search} size={16} />
        <input id="tm-search" type="search" placeholder={t('ht.search')} aria-label={t('ht.search')} value={query} maxLength={20} onChange={(e) => setQuery(e.target.value.slice(0, 20))} /></label>
      <select className="tm-select" aria-label={t('ht.instruments')} value={mode} onChange={(e) => setMode(e.target.value === 'fav' ? 'fav' : 'all')}>
        <option value="all">{t('ht.all')}</option><option value="fav">{t('ht.favorites')}</option>
      </select>
      <div className="tm-scroll">
        <table className="tm-table tm-table--quotes">
          <thead><tr><th scope="col">{t('ht.col.symbol')}</th><th scope="col">{t('ht.col.signal')}</th><th scope="col" className="num">{t('ht.col.bid')}</th><th scope="col" className="num">{t('ht.col.ask')}</th></tr></thead>
          <tbody>
            {list.map((x) => {
              const d = dirOf(x.symbol);
              const fav = favs.includes(x.symbol);
              return (
                <tr key={x.symbol} className={x.symbol === symbol ? 'is-on' : undefined}>
                  <th scope="row">
                    <button type="button" className={`tm-star${fav ? ' is-on' : ''}`} aria-pressed={fav} aria-label={t(fav ? 'ht.fav.remove' : 'ht.fav.add', { symbol: x.symbol })} onClick={() => onFav(x.symbol)}><Icon d={I.star} size={14} /></button>
                    <button type="button" className="tm-sym" onClick={() => onPick(x.symbol)} title={x.name}><SymbolIcon symbol={x.symbol} size={18} /><span>{x.symbol}</span></button>
                  </th>
                  <td>{d ? <span className={`tm-sig tm-sig--${d}`} role="img" aria-label={t(d === 'up' ? 'ht.signal.up' : 'ht.signal.down')}><Icon d={d === 'up' ? I.up : I.down} size={12} /></span> : <span className="tm-muted">–</span>}</td>
                  <td className={`num tm-px${d ? ` tm-px--${d}` : ''}${x.stale ? ' is-stale' : ''}`}>{x.stale ? '—' : x.bid}</td>
                  <td className={`num tm-px${d ? ` tm-px--${d}` : ''}${x.stale ? ' is-stale' : ''}`}>{x.stale ? '—' : x.ask}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!list.length ? <p className="tm-none">{mode === 'fav' && !q ? t('ht.noFav') : t('ht.noMatch')}</p> : null}
      </div>
    </Panel>
  );
}

/* ---------------- calendar ---------------- */
export function CalendarPanel({ state, items, symbolCurrencies, onReload, onClose }: {
  state: 'loading' | 'ok' | 'error'; items: readonly CalEvent[]; symbolCurrencies: readonly string[]; onReload: () => void; onClose: () => void;
}) {
  const { t, locale } = useUI();
  const [mine, setMine] = useState(false);
  const list = mine ? items.filter((e) => symbolCurrencies.includes(e.currency)) : items;
  return (
    <Panel title={t('tm.side.calendar')} onClose={onClose}>
      <label className="tm-toggle"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><span>{t('tm.cal.mine', { list: symbolCurrencies.join(', ') || '—' })}</span></label>
      <div className="tm-scroll">
        {state === 'loading' ? <p className="tm-none" role="status">…</p>
          : state === 'error' ? <div className="tm-none" role="alert"><p>{t('term.err.text')}</p><button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={onReload}>{t('state.retry')}</button></div>
            : !list.length ? <p className="tm-none">{t('tm.cal.none')}</p>
              : (
                <ul className="tm-cal">
                  {list.map((e) => (
                    <li key={e.id} className={`tm-cal__item tm-cal__item--${e.importance}`}>
                      <span className="tm-cal__time tm-num">{new Date(e.time).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
                      <span className="tm-cal__cur">{e.currency}</span>
                      <span className="tm-cal__title">{e.title}</span>
                      <span className="tm-cal__nums tm-num">{[e.actual && `${t('tm.cal.actual')} ${e.actual}`, e.forecast && `${t('tm.cal.forecast')} ${e.forecast}`, e.previous && `${t('tm.cal.previous')} ${e.previous}`].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              )}
      </div>
      <a className="tm-link" href="/analytics?tab=calendar">{t('tm.cal.full')}<Icon d={I.external} size={14} /></a>
    </Panel>
  );
}

/* ---------------- price alerts ---------------- */
export function AlertsPanel({ symbol, digits, bid, alerts, onAdd, onRemove, onClearHit, onClose }: {
  symbol: string; digits: number; bid: string | null; alerts: readonly PriceAlert[]; onAdd: (price: number) => string | null;
  onRemove: (id: string) => void; onClearHit: () => void; onClose: () => void;
}) {
  const { t, locale } = useUI();
  const [price, setPrice] = useState(bid ?? '');
  const [err, setErr] = useState<string | null>(null);
  const add = () => {
    const v = price.trim();
    const n = /^\d{1,12}(\.\d{1,8})?$/.test(v) ? Number(v) : NaN;
    if (!(n > 0)) { setErr(t('tm.alert.bad')); return; }
    const e = onAdd(n);
    setErr(e);
  };
  return (
    <Panel title={t('tm.side.alerts')} onClose={onClose}>
      <p className="tm-muted tm-small">{t('tm.alert.lead')}</p>
      <div className="tm-row">
        <label className="tm-field tm-field--grow"><span>{t('tm.alert.price', { symbol })}</span>
          <input className="tm-in tm-in--box" inputMode="decimal" value={price} maxLength={20} placeholder={bid ?? ''} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, '').slice(0, 20))}
            onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></label>
        <button type="button" className="tm-btn tm-btn--accent" onClick={add}>{t('tm.alert.create')}</button>
      </div>
      {err ? <p className="tm-warn" role="alert">{err}</p> : null}
      <div className="tm-scroll">
        {alerts.length ? (
          <ul className="tm-alerts">
            {alerts.map((a) => (
              <li key={a.id} className={a.hit ? 'is-hit' : undefined}>
                <SymbolIcon symbol={a.symbol} size={16} />
                <span className="tm-num">{a.symbol} {t(a.dir === 'above' ? 'tm.alert.above' : 'tm.alert.below')} {a.price.toFixed(digits && a.symbol === symbol ? digits : Math.min(8, Math.max(0, (String(a.price).split('.')[1] ?? '').length)))}</span>
                <span className="tm-muted tm-small">{a.hit ? t('tm.alert.hitAt', { time: new Date(a.hit).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) }) : t('tm.alert.waiting')}</span>
                <button type="button" className="tm-ib tm-ib--sm" aria-label={t('tm.alert.remove')} title={t('tm.alert.remove')} onClick={() => onRemove(a.id)}><Icon d={I.trash} size={14} /></button>
              </li>
            ))}
          </ul>
        ) : <p className="tm-none">{t('tm.alert.none')}</p>}
      </div>
      {alerts.some((a) => a.hit) ? <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={onClearHit}>{t('tm.alert.clearHit')}</button> : null}
      <p className="tm-muted tm-small">{t('tm.alert.note')}</p>
    </Panel>
  );
}

/* ---------------- market details ---------------- */
export function InfoPanel({ quote, digits, status, hours, onClose }: {
  quote: Quote | undefined; digits: number; status: 'open' | 'closed' | 'unknown'; hours: MarketHours | null; onClose: () => void;
}) {
  const { t } = useUI();
  return (
    <Panel title={t('tm.side.info')} onClose={onClose}>
      {quote ? (
        <div className="tm-scroll">
          <h3 className="tm-info-name"><SymbolIcon symbol={quote.symbol} size={22} /> {quote.symbol}<span className="tm-muted"> · {quote.name}</span></h3>
          <dl className="tm-dl">
            <div><dt>{t('tm.info.status')}</dt><dd>{t(status === 'open' ? 'tm.status.open' : status === 'closed' ? 'tm.status.closed' : 'tm.status.unknown')}</dd></div>
            <div><dt>{t('ht.col.bid')} / {t('ht.col.ask')}</dt><dd className="tm-num">{quote.stale ? '—' : `${quote.bid} / ${quote.ask}`}</dd></div>
            <div><dt>{t('tm.info.digits')}</dt><dd className="tm-num">{digits}</dd></div>
            <div><dt>{t('tm.info.trade')}</dt><dd>{t(quote.trade === 'close_only' ? 'tm.info.closeOnly' : 'tm.info.full')}</dd></div>
          </dl>
          <h3 className="tm-h3" id="tm-hours">{t('tm.hours')} <span className="tm-muted tm-small">(UTC)</span></h3>
          {hours ? (
            <>
              <ul className="tm-hours">{(hours.on ? windowsLabel(hours.windows) : ['24/7']).map((l) => <li key={l} className="tm-num">{l}</li>)}</ul>
              {hours.holidays.length ? (
                <>
                  <h3 className="tm-h3">{t('tm.info.holidays')}</h3>
                  <ul className="tm-hours">{hours.holidays.map((h) => <li key={h.day + h.name}><span className="tm-num">{h.day}</span> · {h.name}</li>)}</ul>
                </>
              ) : null}
            </>
          ) : <p className="tm-none">…</p>}
          <a className="tm-link" href="/contract-specifications">{t('tm.info.specs')}<Icon d={I.external} size={14} /></a>
        </div>
      ) : <p className="tm-none">{t('ht.chartWait')}</p>}
    </Panel>
  );
}

/* ---------------- settings: Show on chart (owner's screenshot 2026-12-13) ---------------- */
const SHOW_KEYS = ['signals', 'hmr', 'alerts', 'positions', 'orders'] as const;
const SHOW_LABEL: Record<(typeof SHOW_KEYS)[number], MessageKey> = { signals: 'tm.show.signals', hmr: 'tm.show.hmr', alerts: 'tm.show.alerts', positions: 'tm.show.positions', orders: 'tm.show.orders' };
const SHOW_HELP: Record<(typeof SHOW_KEYS)[number], MessageKey> = { signals: 'tm.show.signalsHelp', hmr: 'tm.show.hmrHelp', alerts: 'tm.show.alertsHelp', positions: 'tm.show.positionsHelp', orders: 'tm.show.ordersHelp' };
export function SettingsPanel({ settings, onChange, onClose, signalsOn, calendarOn }: { settings: ChartSettings; onChange: (s: ChartSettings) => void; onClose: () => void; signalsOn: boolean; calendarOn: boolean }) {
  const { t } = useUI();
  return (
    <Panel title={t('tm.side.settings')} onClose={onClose}>
      <div className="tm-scroll tm-set">
        <h3 className="tm-set__h">{t('tm.show.title')}</h3>
        {SHOW_KEYS.filter((k) => k !== 'signals' || signalsOn).map((k) => (
          <label key={k} className="tm-toggle tm-toggle--row" title={t(SHOW_HELP[k])}>
            <span>{t(SHOW_LABEL[k])}</span>
            <input type="checkbox" role="switch" checked={settings[k]} onChange={(e) => onChange({ ...settings, [k]: e.target.checked })} />
          </label>
        ))}
        <label className="tm-field tm-set__sel">
          <span>{t('tm.show.align')}</span>
          <select className="tm-select" value={settings.align} onChange={(e) => onChange({ ...settings, align: e.target.value === 'left' ? 'left' : 'right' })}>
            <option value="right">{t('tm.show.right')}</option><option value="left">{t('tm.show.left')}</option>
          </select>
        </label>
        {calendarOn ? (
          <>
            <label className="tm-toggle tm-toggle--row">
              <span>{t('tm.show.calendar')}</span>
              <input type="checkbox" role="switch" checked={settings.events} onChange={(e) => onChange({ ...settings, events: e.target.checked })} />
            </label>
            <div className="tm-set__imp" role="group" aria-label={t('tm.show.impact')}>
              {IMPACTS.map((k) => (
                <label key={k} className={`tm-check-row${settings.events ? '' : ' is-off'}`}>
                  <input type="checkbox" disabled={!settings.events} checked={settings.impacts[k]} onChange={(e) => onChange({ ...settings, impacts: { ...settings.impacts, [k]: e.target.checked } })} />
                  <span>{t(`tm.imp.${k}` as MessageKey)}</span>
                </label>
              ))}
            </div>
          </>
        ) : null}
      </div>
      <p className="tm-muted tm-small tm-pad">{t('tm.show.note')}</p>
    </Panel>
  );
}

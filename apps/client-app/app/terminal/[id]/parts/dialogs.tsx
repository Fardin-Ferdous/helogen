'use client';
// Terminal dialogs (owner's screenshots 2026-12-13): Make a deposit, Compare symbol, Table view and Chart settings.
import { useMemo, useState } from 'react';
import { SymbolIcon, useUI, type MessageKey } from '@helogen/ui';
import { DEFAULT_SETTINGS, IMPACTS, type ChartSettings } from '@/lib/terminal/config';
import { DEFAULT_STYLE, PRECISIONS, RIGHT_BARS, START_BARS, DEFAULT_RIGHT_BARS, DEFAULT_START_BARS, isHex, isPrecision, type ChartStyle, type ColorKey } from '@/lib/terminal/chart-style';
import { DEFAULT_SCALE, type ScaleOptions } from '@/app/_chart/price-chart';
import { Modal } from './modal';
import { Icon, I } from './icons';
import type { Quote } from './side-panels';

/* ---------------- Make a deposit ---------------- */
export function DepositModal({ demoHref, onClose }: { demoHref: string | null; onClose: () => void }) {
  const { t } = useUI();
  return (
    <Modal title={t('tm.dep.title')} onClose={onClose} className="tm-dep">
      <div className="tm-dep__cols">
        <div>
          <h3>{t('ht.demo')}</h3>
          <ul><li>{t('tm.dep.virtual')}</li><li>{t('tm.dep.full')}</li><li className="is-bad">{t('tm.dep.noWithdraw')}</li></ul>
        </div>
        <div>
          <h3>{t('ht.real')}</h3>
          <ul><li>{t('tm.dep.full')}</li><li className="is-good">{t('tm.dep.withdraw')}</li></ul>
        </div>
      </div>
      <div className="tm-dep__btns">
        {demoHref ? <a className="tm-btn tm-btn--soft tm-btn--lg" href={demoHref}>{t('tm.dep.topDemo')}</a>
          : <a className="tm-btn tm-btn--soft tm-btn--lg" href="/accounts">{t('tm.dep.openDemo')}</a>}
        <a className="tm-btn tm-btn--accent tm-btn--lg" href="/deposit">{t('tm.dep.real')}</a>
      </div>
    </Modal>
  );
}

/* ---------------- Compare symbol ---------------- */
export const COMPARE_MAX = 3;
export const COMPARE_COLORS = ['#FF9800', '#2962FF', '#E040FB'] as const;
export function CompareModal({ quotes, main, list, onAdd, onRemove, onOpen, onClose }: {
  quotes: readonly Quote[]; main: string; list: readonly string[]; onAdd: (s: string) => void; onRemove: (s: string) => void; onOpen: (s: string) => void; onClose: () => void;
}) {
  const { t } = useUI();
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const k = q.trim().toUpperCase().replace(/[^A-Z0-9 ]/g, '');
    if (!k) return [];
    return quotes.filter((x) => x.symbol !== main && (x.symbol.includes(k.replace(/ /g, '')) || x.name.toUpperCase().includes(k))).slice(0, 30);
  }, [q, quotes, main]);
  return (
    <Modal title={t('tm.cmp.title')} onClose={onClose} wide className="tm-cmp">
      <label className="tm-cmp__search">
        <Icon d={I.search} size={22} />
        <input type="search" placeholder={t('tm.search')} aria-label={t('tm.search')} value={q} maxLength={30} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="tm-cmp__body">
        {q.trim() ? (
          found.length ? (
            <ul className="tm-cmp__list">
              {found.map((x) => {
                const on = list.includes(x.symbol);
                return (
                  <li key={x.symbol}>
                    <button type="button" className="tm-cmp__row" disabled={!on && list.length >= COMPARE_MAX} onClick={() => (on ? onRemove(x.symbol) : onAdd(x.symbol))}>
                      <SymbolIcon symbol={x.symbol} size={22} /><b>{x.symbol}</b><span className="tm-muted">{x.name}</span>
                      <span className="tm-cmp__act">{on ? t('tm.cmp.added') : t('tm.cmp.add')}</span>
                    </button>
                    <button type="button" className="tm-ib" aria-label={t('tm.cmp.openTab', { symbol: x.symbol })} title={t('tm.cmp.openTab', { symbol: x.symbol })} onClick={() => { onOpen(x.symbol); onClose(); }}><Icon d={I.plus} size={18} /></button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="tm-cmp__empty-text">{t('tm.cmp.none')}</p>
        ) : list.length ? (
          <ul className="tm-cmp__list">
            {list.map((s, i) => (
              <li key={s}>
                <span className="tm-cmp__row"><i className="tm-cmp__dot" data-i={i} /><SymbolIcon symbol={s} size={22} /><b>{s}</b><span className="tm-muted">{quotes.find((x) => x.symbol === s)?.name ?? ''}</span></span>
                <button type="button" className="tm-ib" aria-label={t('tm.cmp.remove', { symbol: s })} title={t('tm.cmp.remove', { symbol: s })} onClick={() => onRemove(s)}><Icon d={I.trash} size={18} /></button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="tm-cmp__empty">
            <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden="true" className="tm-cmp__art">
              <circle cx="56" cy="64" r="54" fill="none" strokeDasharray="14 10" strokeWidth="2.5" />
              <circle cx="52" cy="60" r="16" fill="none" strokeWidth="2.5" /><path d="M64 72l12 12" strokeWidth="2.5" />
              <circle className="tm-cmp__badge" cx="104" cy="28" r="16" /><path className="tm-cmp__plus" d="M104 20v16M96 28h16" strokeWidth="2.5" />
            </svg>
            <p>{t('tm.cmp.empty')}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- Table view ---------------- */
export function TableModal({ title, rows, digits, locale, onClose }: {
  title: string; rows: readonly { t: number; o: number; h: number; l: number; c: number }[]; digits: number; locale: string; onClose: () => void;
}) {
  const { t } = useUI();
  const f = (v: number) => (v / 10 ** digits).toFixed(digits);
  const list = rows.slice(-300).reverse();
  return (
    <Modal title={title} onClose={onClose} wide className="tm-tview">
      {list.length ? (
        <div className="tm-tview__wrap">
          <table className="tm-table">
            <thead><tr><th>{t('tm.tbl.time')}</th><th>{t('tm.tbl.open')}</th><th>{t('tm.tbl.high')}</th><th>{t('tm.tbl.low')}</th><th>{t('tm.tbl.close')}</th><th>{t('tm.tbl.change')}</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const ch = r.o ? ((r.c - r.o) / r.o) * 100 : 0;
                return (
                  <tr key={r.t}>
                    <td>{new Date(r.t).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                    <td className="tm-num">{f(r.o)}</td><td className="tm-num">{f(r.h)}</td><td className="tm-num">{f(r.l)}</td><td className="tm-num">{f(r.c)}</td>
                    <td className={`tm-num ${ch >= 0 ? 'tm-up' : 'tm-down'}`}>{`${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="tm-muted tm-pad">{t('ht.chartWait')}</p>}
    </Modal>
  );
}

/* ---------------- Chart settings (More settings…) ---------------- */
// Owner's brief §13: six sections, and every control changes the chart at once (nothing here is for show).
type SetTab = 'symbol' | 'status' | 'scales' | 'canvas' | 'trading' | 'events';
const SET_TABS: SetTab[] = ['symbol', 'status', 'scales', 'canvas', 'trading', 'events'];
const COLOR_ROWS: Record<'symbol' | 'canvas', { k: ColorKey; v: string }[]> = {
  symbol: [{ k: 'up', v: '--tm-up' }, { k: 'down', v: '--tm-down' }, { k: 'wickUp', v: '--tm-up-wick' }, { k: 'wickDown', v: '--tm-down-wick' }],
  canvas: [{ k: 'bg', v: '--tm-chart' }, { k: 'grid', v: '--tm-grid' }, { k: 'cross', v: '--tm-cross' }],
};
/** The theme colour behind a CSS variable as #rrggbb (the colour box needs one), read from the terminal. */
function themeHex(v: string): string {
  const el = document.querySelector('.tm');
  const raw = el ? getComputedStyle(el).getPropertyValue(v).trim() : '';
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${[...raw.slice(1)].map((c) => c + c).join('')}`.toLowerCase();
  const m = raw.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : '#808080';
}
const SHOW_ROWS = ['positions', 'orders', 'alerts', 'askLine'] as const;
export function ChartSettingsModal({ settings, onChange, style, onStyle, scale, onScale, digits, onClose }: {
  settings: ChartSettings; onChange: (s: ChartSettings) => void; style: ChartStyle; onStyle: (s: ChartStyle) => void;
  scale: ScaleOptions; onScale: (s: ScaleOptions) => void; digits: number; onClose: () => void;
}) {
  const { t } = useUI();
  const [tab, setTab] = useState<SetTab>('symbol');
  const sw = (label: string, on: boolean, set: (v: boolean) => void, key?: string) => (
    <label key={key ?? label} className="tm-switch"><span>{label}</span><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /></label>
  );
  const colors = (rows: { k: ColorKey; v: string }[]) => rows.map(({ k, v }) => (
    <div key={k} className="tm-cs__color">
      <label><span>{t(`tm.cs.c.${k}` as MessageKey)}</span>
        <input type="color" value={style[k] ?? themeHex(v)} onChange={(e) => { const c = e.target.value.toLowerCase(); if (isHex(c)) onStyle({ ...style, [k]: c }); }} /></label>
      {style[k] ? <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => onStyle({ ...style, [k]: null })}>{t('tm.cs.theme')}</button> : <span className="tm-muted tm-small">{t('tm.cs.themeOn')}</span>}
    </div>
  ));
  return (
    <Modal title={t('tm.chartSet.title')} onClose={onClose} wide className="tm-ind tm-cs">
      <div className="tm-ind__body">
        <nav className="tm-ind__side" aria-label={t('tm.chartSet.title')}>
          {SET_TABS.map((k) => (
            <button key={k} type="button" className={`tm-ind__nav${tab === k ? ' is-on' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>{t(`tm.cs.tab.${k}` as MessageKey)}</button>
          ))}
        </nav>
        <div className="tm-chartset__list tm-cs__pane">
          {tab === 'symbol' ? (<>
            <h3 className="tm-set__h">{t('tm.cs.candles')}</h3>
            {colors(COLOR_ROWS.symbol)}
            <label className="tm-field tm-set__sel"><span>{t('tm.cs.precision')}</span>
              <select className="tm-select" value={String(style.precision)} onChange={(e) => { const v = e.target.value === 'auto' ? 'auto' : Number(e.target.value); if (isPrecision(v)) onStyle({ ...style, precision: v }); }}>
                {PRECISIONS.map((p) => <option key={String(p)} value={String(p)}>{p === 'auto' ? t('tm.cs.precAuto', { n: String(digits) }) : (1 / 10 ** p).toFixed(p)}</option>)}
              </select></label>
          </>) : null}
          {tab === 'status' ? (<>
            {(['title', 'ohlc', 'change', 'studies'] as const).map((k) => sw(t(`tm.cs.leg.${k}` as MessageKey), style.legend[k], (v) => onStyle({ ...style, legend: { ...style.legend, [k]: v } }), k))}
          </>) : null}
          {tab === 'scales' ? (<>
            <label className="tm-field tm-set__sel"><span>{t('tm.cs.mode')}</span>
              <select className="tm-select" value={scale.mode} onChange={(e) => { const m = e.target.value; if (m === 'regular' || m === 'percent' || m === 'indexed' || m === 'log') onScale({ ...scale, mode: m }); }}>
                {(['regular', 'percent', 'indexed', 'log'] as const).map((m) => <option key={m} value={m}>{t(`tm.scale.${m}`)}</option>)}
              </select></label>
            <label className="tm-field tm-set__sel"><span>{t('tm.cs.rightBars')}</span>
              <select className="tm-select" value={String(style.rightBars ?? DEFAULT_RIGHT_BARS)} onChange={(e) => { const v = Number(e.target.value); if ((RIGHT_BARS as readonly number[]).includes(v)) onStyle({ ...style, rightBars: v }); }}>
                {RIGHT_BARS.map((b) => <option key={b} value={String(b)}>{t('tm.cs.bars', { n: String(b) })}</option>)}
              </select></label>
            <label className="tm-field tm-set__sel"><span>{t('tm.cs.startBars')}</span>
              <select className="tm-select" value={String(style.startBars ?? DEFAULT_START_BARS)} onChange={(e) => { const v = Number(e.target.value); if ((START_BARS as readonly number[]).includes(v)) onStyle({ ...style, startBars: v }); }}>
                {START_BARS.map((b) => <option key={b} value={String(b)}>{t('tm.cs.bars', { n: String(b) })}</option>)}
              </select></label>
            {sw(t('tm.scale.auto'), scale.auto, (v) => onScale({ ...scale, auto: v }), 'auto')}
            {sw(t('tm.scale.invert'), scale.invert, (v) => onScale({ ...scale, invert: v }), 'invert')}
            {sw(t('tm.scale.lock'), scale.lockRatio, (v) => onScale({ ...scale, lockRatio: v }), 'lock')}
            {sw(t('tm.cs.left'), scale.left, (v) => onScale({ ...scale, left: v }), 'left')}
            {sw(t('tm.scale.lastLabel'), scale.lastLabel, (v) => onScale({ ...scale, lastLabel: v }), 'lastLabel')}
            {sw(t('tm.scale.lastLine'), scale.lastLine, (v) => onScale({ ...scale, lastLine: v }), 'lastLine')}
            {sw(t('tm.scale.countdown'), settings.countdown, (v) => onChange({ ...settings, countdown: v }), 'countdown')}
            {sw(t('tm.scale.plus'), scale.plus, (v) => onScale({ ...scale, plus: v }), 'plus')}
            {sw(t('tm.set.utc'), settings.utc, (v) => onChange({ ...settings, utc: v }), 'utc')}
          </>) : null}
          {tab === 'canvas' ? (<>
            {colors(COLOR_ROWS.canvas)}
            {sw(t('tm.set.grid'), settings.grid, (v) => onChange({ ...settings, grid: v }), 'grid')}
            {sw(t('tm.set.volume'), settings.volume, (v) => onChange({ ...settings, volume: v }), 'volume')}
            {sw(t('tm.set.sessions'), settings.sessions, (v) => onChange({ ...settings, sessions: v }), 'sessions')}
            {sw(t('tm.cs.watermark'), style.watermark, (v) => onStyle({ ...style, watermark: v }), 'watermark')}
          </>) : null}
          {tab === 'trading' ? (<>
            {SHOW_ROWS.map((k) => sw(t(k === 'askLine' ? 'tm.set.askLine' : `tm.show.${k}` as MessageKey), settings[k], (v) => onChange({ ...settings, [k]: v }), k))}
            <label className="tm-field tm-set__sel"><span>{t('tm.show.align')}</span>
              <select className="tm-select" value={settings.align} onChange={(e) => onChange({ ...settings, align: e.target.value === 'left' ? 'left' : 'right' })}>
                <option value="right">{t('tm.show.right')}</option><option value="left">{t('tm.show.left')}</option>
              </select></label>
          </>) : null}
          {tab === 'events' ? (<>
            {sw(t('tm.set.events'), settings.events, (v) => onChange({ ...settings, events: v }), 'events')}
            <div className="tm-set__imp" role="group" aria-label={t('tm.show.impact')}>
              {IMPACTS.map((k) => (
                <label key={k} className={`tm-check-row${settings.events ? '' : ' is-off'}`}>
                  <input type="checkbox" disabled={!settings.events} checked={settings.impacts[k]} onChange={(e) => onChange({ ...settings, impacts: { ...settings.impacts, [k]: e.target.checked } })} />
                  <span>{t(`tm.imp.${k}` as MessageKey)}</span>
                </label>
              ))}
            </div>
          </>) : null}
        </div>
      </div>
      <div className="tm-ss__foot">
        <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => { onStyle(DEFAULT_STYLE); onScale(DEFAULT_SCALE); onChange(DEFAULT_SETTINGS); }}>{t('tm.cs.reset')}</button>
        <button type="button" className="tm-btn tm-btn--sm" onClick={onClose}>{t('tm.cs.done')}</button>
      </div>
    </Modal>
  );
}

'use client';
// Bottom trading panel (reference layout): Open, Pending and Closed tabs; on the right the Columns menu (⋮: drag or
// move rows, switch columns on and off, saved in the browser) and the fold button.
// Closing, cancelling and editing call the server, which checks owner, hours and levels again.
import { useState, type ReactNode } from 'react';
import { SymbolIcon, useUI, type MessageKey } from '@helogen/ui';
import { Icon, I } from './icons';
import { newKey } from './order-form';
import { Pop } from './pop';
import { moveColumn, shiftColumn, type ColumnId, type ColumnPref } from '@/lib/terminal/config';

const NUM = new Set<ColumnId>(['volume', 'openPrice', 'closePrice', 'tp', 'sl', 'ticket', 'margin']);
const COL_KEY: Record<ColumnId, MessageKey> = {
  type: 'ht.col.type', volume: 'ht.col.volume', openPrice: 'ht.col.openPrice', closePrice: 'tm.col.closePrice', tp: 'tm.col.tp', sl: 'tm.col.sl',
  ticket: 'tm.col.id', openTime: 'tm.col.openTime', closeTime: 'tm.col.closeTime', margin: 'tm.col.margin',
};

export interface PositionView { id: string; ticket: string; symbol: string; side: 'buy' | 'sell'; volume: string; openPrice: string; currentPrice: string | null; stopLoss: string | null; takeProfit: string | null; profitMinor: string | null; marginMinor: string; openedAt: string; digits: number }
export interface ClosedView { id: string; ticket: string; symbol: string; side: 'buy' | 'sell'; volume: string; openPrice: string; closePrice: string; profitMinor: string; reason: 'client' | 'stop_loss' | 'take_profit' | 'stop_out' | 'admin'; openedAt: string; closedAt: string }
export interface PendingView { id: string; ticket: string; symbol: string; side: 'buy' | 'sell'; kind: 'limit' | 'stop'; volume: string; price: string; stopLoss: string | null; takeProfit: string | null; status: string; failureReason: string | null; createdAt: string; doneAt: string | null; digits: number }
export type BottomTab = 'open' | 'pending' | 'closed';
type Post = (body: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;

export function BottomTradingPanel({ columns, onColumns, tab, onTab, open, onOpen, positions, pending, closed, loaded, priced, money, priceOf, onPick, post, say, refresh }: {
  columns: readonly ColumnPref[]; onColumns: (v: ColumnPref[]) => void;
  tab: BottomTab; onTab: (t: BottomTab) => void; open: boolean; onOpen: (v: boolean) => void;
  positions: readonly PositionView[]; pending: readonly PendingView[]; closed: readonly ClosedView[]; loaded: boolean; priced: boolean;
  money: (minor: string | bigint, sign?: boolean) => string; priceOf: (symbol: string, side: 'buy' | 'sell') => string | null;
  onPick: (s: string) => void; post: Post; say: (tone: 'ok' | 'error', text: string) => void; refresh: () => Promise<void>;
}) {
  const { t, locale } = useUI();
  const [edit, setEdit] = useState<{ id: string; sl: string; tp: string } | null>(null);
  const [askAll, setAskAll] = useState(false);
  const [drag, setDrag] = useState<ColumnId | null>(null);
  const shown = columns.filter((c) => c.on).map((c) => c.id);
  // The price column means "current" for open trades and pending orders, "close" for closed ones.
  const head = (c: ColumnId, k: BottomTab) => (c === 'closePrice' && k !== 'closed' ? t('ht.col.current') : c === 'openPrice' && k === 'pending' ? t('ht.col.price') : t(COL_KEY[c]));
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const sideText = (s: 'buy' | 'sell') => t(s === 'buy' ? 'ht.buy' : 'ht.sell');
  const tone = (m: string | null) => (m && BigInt(m) > 0n ? 'is-up' : m && BigInt(m) < 0n ? 'is-down' : '');
  const openPl = positions.reduce((a, p) => a + (p.profitMinor ? BigInt(p.profitMinor) : 0n), 0n);

  const act = async (body: Record<string, unknown>, ok: MessageKey) => {
    const r = await post(body);
    say(r.ok ? 'ok' : 'error', r.ok ? t(ok) : r.message ?? t('term.err.text'));
    await refresh();
    return r.ok;
  };
  const closeAll = async () => {
    setAskAll(false);
    let failed = 0;
    for (const p of positions) { const r = await post({ action: 'close', positionId: p.id, idempotencyKey: newKey() }); if (!r.ok) failed++; }
    say(failed ? 'error' : 'ok', t(failed ? 'ht.done.closeSome' : 'ht.done.closeAll'));
    await refresh();
  };
  const sym = (s: string) => <button type="button" className="tm-sym" onClick={() => onPick(s)}><SymbolIcon symbol={s} size={16} /><span>{s}</span></button>;

  return (
    <section className={`tm-bottom${open ? ' is-open' : ''}`} aria-label={t('tm.bottom.label')}>
      <div className="tm-bottom__head">
        <div role="tablist" aria-label={t('tm.bottom.label')} className="tm-btabs">
          {(['open', 'pending', 'closed'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k && open ? 'is-on' : undefined} onClick={() => { onTab(k); onOpen(true); }}>
              {t(`ht.tabs.${k}`)}
              {k === 'open' && positions.length ? <span className="tm-count">{positions.length}</span> : null}
              {k === 'pending' && pending.length ? <span className="tm-count">{pending.length}</span> : null}
            </button>
          ))}
        </div>
        <div className="tm-bottom__tools">
          {open && tab === 'open' && positions.length ? (
            <>
              <span className="tm-muted">{t('ht.totalPnl')}</span>
              <strong className={`tm-num ${openPl > 0n ? 'is-up' : openPl < 0n ? 'is-down' : ''}`}>{priced ? money(openPl, true) : '—'}</strong>
              {askAll ? (
                <span className="tm-confirm" role="group" aria-label={t('ht.closeAllAsk', { n: String(positions.length) })}>
                  <span>{t('ht.closeAllAsk', { n: String(positions.length) })}</span>
                  <button type="button" className="tm-btn tm-btn--sell tm-btn--sm" onClick={() => void closeAll()}>{t('ht.closeAll')}</button>
                  <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setAskAll(false)}>{t('ht.cancel')}</button>
                </span>
              ) : <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setAskAll(true)}>{t('ht.closeAll')}</button>}
            </>
          ) : null}
          <Pop label={t('tm.cols.title')} align="end" btnClass="tm-ib tm-ib--box" className="tm-pop--cols" title={t('tm.cols.title')} trigger={<Icon d={I.dots} size={20} />}>
            {() => (
              <>
                <p className="tm-menu__title">{t('tm.cols.title')}</p>
                <ul className="tm-cols">
                  {columns.map((c) => (
                    <li key={c.id} className={`tm-cols__row${drag === c.id ? ' is-drag' : ''}`} draggable onDragStart={() => setDrag(c.id)} onDragEnd={() => setDrag(null)}
                      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (drag) onColumns(moveColumn(columns, drag, c.id)); setDrag(null); }}>
                      <span className="tm-ins__grip" aria-hidden="true">⋮⋮</span>
                      <label className="tm-switch"><span>{t(COL_KEY[c.id])}</span>
                        <input type="checkbox" role="switch" checked={c.on} onChange={(e) => onColumns(columns.map((x) => (x.id === c.id ? { ...x, on: e.target.checked } : x)))} /></label>
                      <span className="tm-cols__move">
                        <button type="button" className="tm-ib tm-ib--sm" aria-label={t('tm.cols.up', { name: t(COL_KEY[c.id]) })} onClick={() => onColumns(shiftColumn(columns, c.id, -1))}><Icon d={I.chevUp} size={14} /></button>
                        <button type="button" className="tm-ib tm-ib--sm" aria-label={t('tm.cols.down', { name: t(COL_KEY[c.id]) })} onClick={() => onColumns(shiftColumn(columns, c.id, 1))}><Icon d={I.chevDown} size={14} /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Pop>
          <button type="button" className="tm-ib" aria-expanded={open} aria-label={t(open ? 'ht.panel.collapse' : 'ht.panel.expand')} title={t(open ? 'ht.panel.collapse' : 'ht.panel.expand')} onClick={() => onOpen(!open)}>
            <Icon d={open ? I.chevDown : I.chevUp} size={20} />
          </button>
        </div>
      </div>
      {open ? (
        <div className="tm-scroll" role="tabpanel">
          {tab === 'open' ? (positions.length ? (
            <table className="tm-table">
              <thead><tr><th scope="col">{t('ht.col.symbol')}</th>{shown.map((c) => <th key={c} scope="col" className={NUM.has(c) ? 'num' : undefined}>{head(c, 'open')}</th>)}
                <th scope="col" className="num">{t('ht.col.pnl')}</th><th scope="col"><span className="sr-only">{t('term.col.actions')}</span></th></tr></thead>
              <tbody>
                {positions.map((p) => {
                  const editing = edit?.id === p.id;
                  const cell: Record<ColumnId, ReactNode> = {
                    type: <span className={`tm-side tm-side--${p.side}`}>{sideText(p.side)}</span>, volume: p.volume, openPrice: p.openPrice, closePrice: p.currentPrice ?? '—',
                    tp: editing ? <input className="tm-in tm-in--sm" inputMode="decimal" aria-label={t('ht.tp')} value={edit.tp} maxLength={20} onChange={(e) => setEdit({ ...edit, tp: e.target.value.slice(0, 20) })} /> : p.takeProfit ?? '—',
                    sl: editing ? <input className="tm-in tm-in--sm" inputMode="decimal" aria-label={t('ht.sl')} value={edit.sl} maxLength={20} onChange={(e) => setEdit({ ...edit, sl: e.target.value.slice(0, 20) })} /> : p.stopLoss ?? '—',
                    ticket: p.ticket, openTime: when(p.openedAt), closeTime: '—', margin: money(p.marginMinor),
                  };
                  return (
                    <tr key={p.id}>
                      <th scope="row">{sym(p.symbol)}</th>
                      {shown.map((c) => <td key={c} className={NUM.has(c) ? 'num' : undefined}>{cell[c]}</td>)}
                      <td className={`num ${tone(p.profitMinor)}`}>{p.profitMinor === null ? '—' : money(p.profitMinor, true)}</td>
                      <td className="tm-act">
                        {editing ? (
                          <>
                            <button type="button" className="tm-btn tm-btn--accent tm-btn--sm" onClick={() => void act({ action: 'modify', positionId: edit.id, stopLoss: edit.sl.trim(), takeProfit: edit.tp.trim() }, 'ht.done.modify').then((ok) => { if (ok) setEdit(null); })}>{t('ht.save')}</button>
                            <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setEdit(null)}>{t('ht.cancel')}</button>
                          </>
                        ) : (
                          <>
                            <button type="button" className="tm-ib" aria-label={t('ht.editPos', { ticket: p.ticket })} title={t('ht.editPos', { ticket: p.ticket })} onClick={() => setEdit({ id: p.id, sl: p.stopLoss ?? '', tp: p.takeProfit ?? '' })}><Icon d={I.edit} size={15} /></button>
                            <button type="button" className="tm-ib" aria-label={t('ht.closePos', { ticket: p.ticket })} title={t('ht.closePos', { ticket: p.ticket })} onClick={() => void act({ action: 'close', positionId: p.id, idempotencyKey: newKey() }, 'ht.done.close')}><Icon d={I.close} size={15} /></button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <Empty text={t('ht.noOpen')} loading={!loaded} />) : tab === 'pending' ? (pending.length ? (
            <table className="tm-table">
              <thead><tr><th scope="col">{t('ht.col.symbol')}</th>{shown.map((c) => <th key={c} scope="col" className={NUM.has(c) ? 'num' : undefined}>{head(c, 'pending')}</th>)}
                <th scope="col"><span className="sr-only">{t('term.col.actions')}</span></th></tr></thead>
              <tbody>
                {pending.map((o) => {
                  const cell: Record<ColumnId, ReactNode> = {
                    type: <span className={`tm-side tm-side--${o.side}`}>{t(`ht.kind.${o.side}_${o.kind}` as MessageKey)}</span>, volume: o.volume, openPrice: o.price,
                    closePrice: priceOf(o.symbol, o.side) ?? '—', tp: o.takeProfit ?? '—', sl: o.stopLoss ?? '—', ticket: o.ticket, openTime: when(o.createdAt), closeTime: '—', margin: '—',
                  };
                  return (
                    <tr key={o.id}>
                      <th scope="row">{sym(o.symbol)}</th>
                      {shown.map((c) => <td key={c} className={NUM.has(c) ? 'num' : undefined}>{cell[c]}</td>)}
                      <td className="tm-act"><button type="button" className="tm-ib" aria-label={t('ht.cancelOrder', { ticket: o.ticket })} title={t('ht.cancelOrder', { ticket: o.ticket })} onClick={() => void act({ action: 'cancelPending', orderId: o.id }, 'ht.done.cancel')}><Icon d={I.close} size={15} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <Empty text={t('ht.noPending')} loading={!loaded} />) : closed.length ? (
            <table className="tm-table">
              <thead><tr><th scope="col">{t('ht.col.symbol')}</th>{shown.map((c) => <th key={c} scope="col" className={NUM.has(c) ? 'num' : undefined}>{head(c, 'closed')}</th>)}
                <th scope="col">{t('ht.col.by')}</th><th scope="col" className="num">{t('ht.col.pnl')}</th></tr></thead>
              <tbody>
                {closed.map((c) => {
                  const cell: Record<ColumnId, ReactNode> = {
                    type: <span className={`tm-side tm-side--${c.side}`}>{sideText(c.side)}</span>, volume: c.volume, openPrice: c.openPrice, closePrice: c.closePrice,
                    tp: '—', sl: '—', ticket: c.ticket, openTime: when(c.openedAt), closeTime: when(c.closedAt), margin: '—',
                  };
                  return (
                    <tr key={c.id}>
                      <th scope="row">{sym(c.symbol)}</th>
                      {shown.map((k) => <td key={k} className={NUM.has(k) ? 'num' : undefined}>{cell[k]}</td>)}
                      <td>{t(`term.reason.${c.reason}` as MessageKey)}</td>
                      <td className={`num ${tone(c.profitMinor)}`}>{money(c.profitMinor, true)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <Empty text={t('ht.noClosed')} loading={!loaded} />}
        </div>
      ) : null}
    </section>
  );
}

function Empty({ text, loading }: { text: string; loading: boolean }) {
  return (
    <div className="tm-emptybox">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2M3 12h18" /></svg>
      <span>{loading ? '…' : text}</span>
    </div>
  );
}

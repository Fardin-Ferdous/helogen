'use client';
// Right information panel (reference layout): the market's icon and name with a close button; while the market is
// closed, the reason and when the regular session opens, with a link to its trading hours; while it is open, the order
// form. The open/closed state comes from the trading hours the server uses for orders (the server decides; this explains).
import type { ReactNode } from 'react';
import { useUI } from '@helogen/ui';
import { untilText } from '@helogen/trading/hours';
import { Icon, I } from './icons';
import { PairIcon, symbolLabel } from './instrument-tabs';

export type MarketState = { open: true } | { open: false; holiday: string | null; nextOpen: number | null; since: number | null; now: number };

export function MarketInfoPanel({ symbol, name, category, state, onClose, onHours, children }: {
  symbol: string; name: string; category?: string; state: MarketState; onClose: () => void; onHours: () => void; children: ReactNode;
}) {
  const { t } = useUI();
  // How long this closure lasts in all (from when it began to when it ends) tells a daily break from a weekend.
  const span = !state.open && state.nextOpen && state.since !== null ? state.nextOpen - state.since : null;
  const title = state.open ? '' : state.holiday ? t('tm.closed.holiday', { name: state.holiday })
    : span !== null && span <= 6 * 3_600_000 ? t('tm.closed.break')
    : span !== null && span >= 24 * 3_600_000 ? t('tm.closed.weekend') : t('tm.closed.title');
  return (
    <aside className="tm-info" aria-label={t('tm.info.label', { symbol })}>
      <div className="tm-info__head">
        <h2><PairIcon symbol={symbol} category={category} size={22} /><span title={name}>{symbolLabel(symbol, category)}</span></h2>
        <button type="button" className="tm-ib" aria-label={t('tm.info.close')} title={t('tm.info.close')} onClick={onClose}><Icon d={I.close} size={20} /></button>
      </div>
      {state.open ? children : (
        <div className="tm-closed" role="status">
          <span className="tm-closed__icon"><Icon d={I.ban} size={20} stroke={2} /></span>
          <div>
            <strong>{title}</strong>
            <p>{state.nextOpen ? t('tm.closed.opensIn', { time: untilText(state.now, state.nextOpen) }) : t('tm.closed.noNext')}</p>
            <button type="button" className="tm-link" onClick={onHours}>{t('tm.hours')}<Icon d={I.external} size={16} /></button>
          </div>
        </div>
      )}
    </aside>
  );
}

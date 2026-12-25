'use client';
// Symbol search (owner, 2026-12-14, TradingView-style): opened from the symbol name on the chart. Only the markets
// the staff offer right now (the live quote list); filter by kind; ↑/↓ to move, Enter to open, Esc to close.
// Change interval: opened from the frame next to the name, or by typing a digit on the chart.
import { useEffect, useMemo, useRef, useState } from 'react';
import { SymbolIcon, useUI, type MessageKey } from '@helogen/ui';
import { Modal } from './modal';
import { Icon, I } from './icons';
import { describeInterval, parseInterval } from '@/lib/terminal/interval';
import type { Quote } from './side-panels';
import { searchSymbols, SEARCH_KINDS as KINDS, type SearchKind as Kind } from '@/lib/terminal/symbol-search';

export function SymbolSearchModal({ quotes, current, onPick, onClose }: {
  quotes: readonly Quote[]; current: string; onPick: (symbol: string) => void; onClose: () => void;
}) {
  const { t } = useUI();
  const [q, setQ] = useState(current);
  const [kind, setKind] = useState<Kind>('all');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const kinds = useMemo(() => KINDS.filter((k) => k === 'all' || quotes.some((x) => x.category === k)), [quotes]);
  const rows = useMemo(() => searchSymbols(quotes, q, kind), [quotes, q, kind]);
  useEffect(() => { input.current?.select(); }, []);
  useEffect(() => { setAt(0); }, [q, kind]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const choose = (s: string | undefined) => { if (s) { onPick(s); onClose(); } };
  return (
    <Modal title={t('tm.sym.title')} onClose={onClose} wide className="tm-cmp tm-symsearch">
      <label className="tm-cmp__search">
        <Icon d={I.search} size={22} />
        <input ref={input} type="search" placeholder={t('tm.search')} aria-label={t('tm.search')} value={q} maxLength={30}
          role="combobox" aria-expanded="true" aria-controls="tm-sym-list" aria-activedescendant={rows[at] ? `tm-sym-${rows[at]!.symbol}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(rows.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); choose(rows[at]?.symbol); }
          }} />
      </label>
      <div className="tm-sym__kinds" role="tablist" aria-label={t('tm.sym.title')}>
        {kinds.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} className={`tm-sym__kind${kind === k ? ' is-on' : ''}`} onClick={() => { setKind(k); input.current?.focus(); }}>
            {t((k === 'all' ? 'tm.grp.all' : `mkt.cat.${k}`) as MessageKey)}
          </button>
        ))}
      </div>
      <div className="tm-cmp__body">
        {rows.length ? (
          <>
            <div className="tm-sym__head" aria-hidden="true"><span>{t('tm.sym.colSymbol')}</span><span>{t('tm.sym.colDesc')}</span></div>
            <ul ref={list} id="tm-sym-list" className="tm-cmp__list" role="listbox" aria-label={t('tm.sym.title')}>
              {rows.map((x, i) => (
                <li key={x.symbol} role="presentation">
                  <button type="button" id={`tm-sym-${x.symbol}`} role="option" aria-selected={i === at} data-i={i}
                    className={`tm-cmp__row tm-sym__row${i === at ? ' is-on' : ''}${x.symbol === current ? ' is-cur' : ''}`}
                    onMouseEnter={() => setAt(i)} onClick={() => choose(x.symbol)}>
                    <SymbolIcon symbol={x.symbol} size={22} /><b className="tm-sym__code">{x.symbol}</b>
                    <span className="tm-sym__name">{x.name}</span>
                    <span className="tm-sym__cat tm-muted">{x.category ? t(`mkt.cat.${x.category}` as MessageKey) : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="tm-cmp__empty-text">{t('tm.sym.none')}</p>}
      </div>
    </Modal>
  );
}

export function IntervalBox({ start, onPick, onClose }: { start: string; onPick: (tf: number) => void; onClose: () => void }) {
  const { t } = useUI();
  const [v, setV] = useState(start);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const tf = parseInterval(v);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = input.current;
    if (el) { el.focus(); if (start.length > 1) el.select(); else el.setSelectionRange(el.value.length, el.value.length); }
    const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) close.current(); };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); before?.focus?.(); };
  }, [start]);
  const d = tf === null ? null : describeInterval(tf);
  return (
    <div ref={box} className="tm-ivl" role="dialog" aria-modal="false" aria-label={t('tm.ivl.title')}>
      <h2 className="tm-ivl__title">{t('tm.ivl.title')}</h2>
      <input ref={input} className="tm-ivl__input" value={v} maxLength={6} aria-label={t('tm.ivl.title')} aria-describedby="tm-ivl-say" autoComplete="off" spellCheck={false}
        onChange={(e) => setV(e.target.value.replace(/[^0-9a-zA-Z]/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if (e.key === 'Enter') { e.preventDefault(); if (tf !== null) { onPick(tf); onClose(); } }
        }} />
      <p id="tm-ivl-say" className={`tm-ivl__say${d ? '' : ' is-bad'}`} role="status">
        {d ? t(`tm.ivl.${d.unit}${d.n === 1 ? '' : 's'}` as MessageKey, { n: String(d.n) }) : v.trim() ? t('tm.ivl.none') : t('tm.ivl.hint')}
      </p>
    </div>
  );
}

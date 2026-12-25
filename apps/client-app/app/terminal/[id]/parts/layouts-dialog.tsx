'use client';
// Chart layout saving (owner's brief and 8 reference screenshots, 2026-12-14).
// LayoutNameDialog: "Save New Chart Layout", "Make copy of chart layout" and "Rename chart layout" (label, name box
// filled in and selected, Cancel / action; the action is off while the box is empty).
// LayoutsDialog: "Layouts" with search, a LAYOUT NAME header with 4 sort orders, and rows "name" over
// "XAU/USD, 1m (Dec 14, 2026, 23:02)"; a click opens the layout. Delete stays on each row, asked once.
// Names are checked here and again on the server.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { type SavedLayout } from '@/lib/terminal/workspace';
import { cleanLayoutName, listLayouts, layoutLine, LAYOUT_SORTS, type LayoutSort } from '@/lib/terminal/layout-list';
import { tfLabel } from '@/app/_chart/price-chart';
import { Icon, I } from './icons';
import { Modal } from './modal';
import { Pop } from './pop';

/** Sort icons: an arrow (up = A to Z / oldest first) beside three shrinking lines. */
export const SORT_UP = <><path d="M7 20V5M3.5 8.5L7 5l3.5 3.5" /><path d="M13 7h8M13 12h6M13 17h4" /></>;
export const SORT_DOWN = <><path d="M7 4v15M3.5 15.5L7 19l3.5-3.5" /><path d="M13 7h8M13 12h6M13 17h4" /></>;
const SORT_ICON: Record<LayoutSort, typeof SORT_UP> = { nameAsc: SORT_UP, nameDesc: SORT_DOWN, dateAsc: SORT_UP, dateDesc: SORT_DOWN };

export function LayoutNameDialog({ title, label, initial, okLabel, busy, onOk, onClose }: {
  title: string; label: string; initial: string; okLabel: string; busy: boolean;
  /** Resolves to an error message to show, or null when it worked (the dialog is then closed by the caller). */
  onOk: (name: string) => Promise<string | null>; onClose: () => void;
}) {
  const { t } = useUI();
  const [name, setName] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  // The name is selected, ready to type over (as in the reference).
  useEffect(() => { const id = window.requestAnimationFrame(() => { box.current?.focus(); box.current?.select(); }); return () => window.cancelAnimationFrame(id); }, []);
  const empty = !name.trim();
  const submit = async () => {
    if (empty || busy) return;
    const n = cleanLayoutName(name);
    if (!n) { setErr(t('tm.lay.badName')); return; }
    setErr(await onOk(n));
  };
  return (
    <Modal title={title} onClose={onClose} className="tm-layname">
      <form className="tm-layname__body" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="tm-layname__label" htmlFor="tm-layname-input">{label}</label>
        <input id="tm-layname-input" ref={box} className="tm-ss__input tm-layname__input" maxLength={40} autoComplete="off" value={name} aria-invalid={Boolean(err)}
          onChange={(e) => { setName(e.target.value.slice(0, 40)); setErr(null); }} />
        {err ? <p className="tm-ss__err" role="alert">{err}</p> : null}
        <div className="tm-layname__foot">
          <button type="button" className="tm-btn tm-btn--ghost" onClick={onClose}>{t('tm.ss.cancel')}</button>
          <button type="submit" className="tm-btn tm-layname__ok" disabled={empty || busy}>{okLabel}</button>
        </div>
      </form>
    </Modal>
  );
}

export function LayoutsDialog({ layouts, active, busy, sort, onSort, onOpen, onDelete, onClose }: {
  layouts: readonly SavedLayout[] | null; active: string | null; busy: boolean;
  sort: LayoutSort; onSort: (s: LayoutSort) => void;
  onOpen: (id: string) => void; onDelete: (id: string) => Promise<boolean>; onClose: () => void;
}) {
  const { t } = useUI();
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState<string | null>(null);
  const shown = useMemo(() => listLayouts(layouts ?? [], q, sort), [layouts, q, sort]);
  return (
    <Modal title={t('tm.lay.title')} onClose={onClose} className="tm-lays">
      <label className="tm-lays__search">
        <Icon thin d={I.search} size={22} />
        <input type="search" placeholder={t('tm.lay.search')} aria-label={t('tm.lay.search')} maxLength={40} value={q} onChange={(e) => setQ(e.target.value.slice(0, 40))} />
      </label>
      <div className="tm-lays__head">
        <span>{t('tm.lay.nameCol')}</span>
        <Pop label={t('tm.lay.sort')} title={t('tm.lay.sort')} align="end" trigger={<Icon thin d={SORT_ICON[sort]} size={20} />}>
          {(close) => (
            <div className="tm-menu" role="menu">
              {LAYOUT_SORTS.map((s) => (
                <button key={s} type="button" role="menuitemradio" aria-checked={s === sort} className={`tm-menu__item${s === sort ? ' is-on' : ''}`} onClick={() => { onSort(s); close(); }}>
                  <Icon thin d={SORT_ICON[s]} size={18} />{t(`tm.lay.sort.${s}` as MessageKey)}
                </button>
              ))}
            </div>
          )}
        </Pop>
      </div>
      {layouts === null ? <p className="tm-ind__empty" role="status">{t('tm.lay.loading')}</p>
        : !layouts.length ? <p className="tm-ind__empty">{t('tm.lay.none')}</p>
        : !shown.length ? <p className="tm-ind__empty">{t('tm.lay.noMatch')}</p> : (
          <ul className="tm-lays__list">
            {shown.map((l) => (
              <li key={l.id} className={`tm-lays__row${l.id === active ? ' is-on' : ''}`}>
                {ask === l.id ? (
                  <div className="tm-ask" role="alertdialog" aria-label={t('tm.lay.delete', { name: l.name })}>
                    <p>{t('tm.lay.deleteAsk', { name: l.name })}</p>
                    <div className="tm-ask__row">
                      <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setAsk(null)}>{t('tm.draw.cancel')}</button>
                      <button type="button" className="tm-btn tm-btn--sell tm-btn--sm" disabled={busy} onClick={() => void onDelete(l.id).then((ok) => { if (ok) setAsk(null); })}>{t('tm.lay.deleteBtn')}</button>
                    </div>
                  </div>
                ) : (<>
                  <button type="button" className="tm-lays__open" aria-current={l.id === active ? 'true' : undefined} onClick={() => onOpen(l.id)}>
                    <strong>{l.name}</strong><small>{layoutLine(l, tfLabel)}</small>
                  </button>
                  <button type="button" className="tm-ib tm-lays__del" aria-label={t('tm.lay.delete', { name: l.name })} title={t('tm.lay.delete', { name: l.name })} onClick={() => setAsk(l.id)}><Icon d={I.trash} size={18} /></button>
                </>)}
              </li>
            ))}
          </ul>
        )}
    </Modal>
  );
}

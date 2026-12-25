'use client';
// Centred dialog for the terminal (Compare symbol, Make a deposit, Table view, Chart settings). Closes on Esc, on the
// close button and on a click on the dimmed backdrop; focus moves into the dialog and back to where it was.
import { useEffect, useRef, type ReactNode } from 'react';
import { useUI } from '@helogen/ui';
import { Icon, I } from './icons';

export function Modal({ title, onClose, children, wide = false, className = '' }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  const { t } = useUI();
  const box = useRef<HTMLDivElement>(null);
  // The latest onClose, so a parent that passes a new function each render does not re-run the focus below
  // (that moved focus to the first button while the customer was typing, and Enter then pressed it).
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>('input, button:not(.tm-modal__x), a, select, textarea') ?? box.current;
    first?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);
  return (
    <div className="tm-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={`tm-modal__box${wide ? ' tm-modal__box--wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="tm-modal__head">
          <h2>{title}</h2>
          <button type="button" className="tm-ib tm-modal__x" aria-label={t('tm.close')} title={t('tm.close')} onClick={onClose}><Icon d={I.close} size={22} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

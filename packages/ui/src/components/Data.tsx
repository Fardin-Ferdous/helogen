'use client';

import type { ReactNode } from 'react';
import { Illustration, type IllustrationName } from './Illustration.tsx';
import { clsx } from 'clsx';
import { useUI } from './UIProvider.tsx';
import { Button } from './Button.tsx';

/* ------------------------------------------------------------------ */
/* StateView: the six states every screen must handle (UX quality bar)  */
/* ------------------------------------------------------------------ */
export type ViewState = 'loading' | 'empty' | 'partial' | 'error' | 'offline' | 'success';

export function StateView({
  state,
  title,
  message,
  onRetry,
  action,
  children,
  skeletonRows = 3,
  art,
}: {
  state: ViewState;
  title?: ReactNode;
  message?: ReactNode;
  onRetry?: () => void | Promise<unknown>;
  action?: ReactNode;
  /** Content shown for 'partial' and 'success'. */
  children?: ReactNode;
  skeletonRows?: number;
  /** The 3D picture for empty, error and offline (a sensible one is picked when left out). */
  art?: IllustrationName;
}) {
  const { t } = useUI();

  if (state === 'loading') {
    return (
      <div className="h-state h-state--loading" role="status" aria-live="polite" aria-busy="true">
        <span className="h-sr">{t('state.loading')}</span>
        {Array.from({ length: Math.max(1, Math.min(skeletonRows, 12)) }, (_, i) => (
          <span key={i} className="h-skeleton" aria-hidden="true" />
        ))}
      </div>
    );
  }
  if (state === 'partial' || state === 'success') {
    return (
      <div className={clsx('h-state', `h-state--${state}`)}>
        {state === 'partial' ? (
          <p className="h-state__note" role="status">
            <span aria-hidden="true">● </span>
            {message ?? t('state.partial')}
          </p>
        ) : null}
        {children}
      </div>
    );
  }
  const copy = {
    empty: [t('state.empty.title'), t('state.empty.text'), 'box'],
    error: [t('state.error.title'), t('state.error.text'), 'alert'],
    offline: [t('state.offline.title'), t('state.offline.text'), 'cloud'],
  }[state] as [string, string, IllustrationName];
  return (
    <div className={clsx('h-state', `h-state--${state}`)} role={state === 'error' ? 'alert' : 'status'}>
      <span className="h-state__icon" aria-hidden="true"><Illustration name={art ?? copy[2]} size={state === 'empty' ? 112 : 96} /></span>
      <p className="h-state__title">{title ?? copy[0]}</p>
      <p className="h-state__text">{message ?? copy[1]}</p>
      {action ?? (onRetry && state !== 'empty' ? (
        <Button variant="secondary" onClick={onRetry}>
          {t('state.retry')}
        </Button>
      ) : null)}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* DataTable                                                            */
/* ------------------------------------------------------------------ */
export interface Column<R> {
  key: string;
  header: ReactNode;
  cell: (row: R) => ReactNode;
  align?: 'start' | 'end';
  numeric?: boolean;
}

export function DataTable<R>({
  caption,
  columns,
  rows,
  rowKey,
  state = 'success',
  onRetry,
  emptyTitle,
  emptyText,
  minWidth = 640,
}: {
  caption: string;
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  state?: ViewState;
  onRetry?: () => void | Promise<unknown>;
  emptyTitle?: ReactNode;
  emptyText?: ReactNode;
  minWidth?: number;
}) {
  const { t } = useUI();
  const effective: ViewState = state === 'success' && rows.length === 0 ? 'empty' : state;
  if (effective !== 'success' && effective !== 'partial') {
    return <StateView state={effective} onRetry={onRetry} title={emptyTitle} message={emptyText} />;
  }
  const table = (
    <div className="h-table-wrap" tabIndex={0} role="region" aria-label={`${caption}. ${t('table.scroll')}`}>
      <table className="h-table" style={{ minWidth }}>
        <caption className="h-sr">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={clsx(c.align === 'end' && 'h-end')}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)}>
              {columns.map((c) => (
                <td key={c.key} className={clsx(c.align === 'end' && 'h-end', c.numeric && 'h-num')}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return effective === 'partial' ? <StateView state="partial">{table}</StateView> : table;
}

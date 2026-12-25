'use client';

import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { formatMoney, type MoneyFormat } from '../i18n/index.ts';
import { useUI } from './UIProvider.tsx';

/* ---------------- Card ---------------- */
export function Card({
  title,
  actions,
  hero = false,
  children,
  className,
  headingLevel = 2,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  hero?: boolean;
  children?: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={clsx('h-card', hero && 'h-card--hero', className)}>
      {(title || actions) && (
        <header className="h-card__head">
          {title ? <H className="h-card__title">{title}</H> : <span />}
          {actions ? <div className="h-card__actions">{actions}</div> : null}
        </header>
      )}
      {children}
    </section>
  );
}

/* ---------------- Status pill ---------------- */
export type Tone = 'success' | 'pending' | 'error' | 'info' | 'neutral';
const TONE_ICON: Record<Tone, string> = { success: '✓', pending: '●', error: '✕', info: 'i', neutral: '–' };

/** Status never relies on colour alone: every tone has its own symbol. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={clsx('h-pill', `h-pill--${tone}`)}>
      <span className="h-pill__icon" aria-hidden="true">{TONE_ICON[tone]}</span>
      {children}
    </span>
  );
}

/* ---------------- Money ---------------- */
export interface MoneyProps extends Omit<MoneyFormat, 'locale'> {
  minor: bigint | number;
  currency: string;
  /** Colour and arrow for profit/loss. Only for P/L, never for balances. */
  pnl?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Money({ minor, currency, pnl = false, size = 'md', sign, digits, symbol }: MoneyProps) {
  const { locale, t } = useUI();
  const v = BigInt(minor);
  const dirn = !pnl || v === 0n ? 'flat' : v > 0n ? 'up' : 'down';
  const text = formatMoney(v, currency, { locale, digits, symbol, sign: pnl ? 'always' : sign });
  return (
    <span className={clsx('h-money', `h-money--${size}`, pnl && `h-money--${dirn}`)}>
      {dirn !== 'flat' ? (
        <>
          <span aria-hidden="true">{dirn === 'up' ? '▲ ' : '▼ '}</span>
          <span className="h-sr">{t(dirn === 'up' ? 'money.up' : 'money.down')} </span>
        </>
      ) : null}
      {text}
    </span>
  );
}

/* ---------------- Price with staleness ---------------- */
export function Price({ value, fraction = 5, stale = false }: { value: string; fraction?: number; stale?: boolean }) {
  const { t } = useUI();
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error('Price value must be a decimal string');
  const [i = '0', f = ''] = value.split('.');
  const shown = `${i}.${f.padEnd(fraction, '0').slice(0, fraction)}`;
  return (
    <span className={clsx('h-price', stale && 'h-price--stale')}>
      {shown}
      {stale ? (
        <span className="h-price__stale" title={t('price.stale')}>
          <span aria-hidden="true"> ⚠</span>
          <span className="h-sr"> {t('price.stale')}</span>
        </span>
      ) : null}
    </span>
  );
}

/* ---------------- Banner ---------------- */
export function Banner({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: Exclude<Tone, 'neutral'>;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={clsx('h-banner', `h-banner--${tone}`)} role={tone === 'error' ? 'alert' : 'status'}>
      <div className="h-banner__body">
        <strong className="h-banner__title">{title}</strong>
        {children ? <div className="h-banner__text">{children}</div> : null}
      </div>
      {action ? <div className="h-banner__action">{action}</div> : null}
    </div>
  );
}

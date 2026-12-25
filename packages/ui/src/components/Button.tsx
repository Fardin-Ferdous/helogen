'use client';

import { useRef, useState, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUI } from './UIProvider.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  variant?: ButtonVariant;
  size?: 'md' | 'lg';
  /** Shows a spinner and blocks clicks. */
  loading?: boolean;
  /**
   * If onClick returns a promise, the button locks until it settles.
   * Prevents double submits on money actions (UX bar: "button locks after one tap").
   */
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
  icon?: ReactNode;
  fullWidth?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  onClick,
  icon,
  fullWidth,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const { t } = useUI();
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const busy = loading || pending;

  async function handle(e: MouseEvent<HTMLButtonElement>) {
    if (busy || inFlight.current || !onClick) return;
    const r = onClick(e);
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      inFlight.current = true;
      setPending(true);
      try {
        await r;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  return (
    <button
      {...rest}
      type={type}
      className={clsx('h-btn', `h-btn--${variant}`, `h-btn--${size}`, fullWidth && 'h-btn--full', className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={handle}
    >
      {busy ? <span className="h-spinner" aria-hidden="true" /> : icon ? <span className="h-btn__icon" aria-hidden="true">{icon}</span> : null}
      <span>{busy ? t('button.working') : children}</span>
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Required: what the button does, read by screen readers. */
  label: string;
  icon: ReactNode;
  badge?: number;
}

export function IconButton({ label, icon, badge, className, type = 'button', ...rest }: IconButtonProps) {
  if (!label || !label.trim()) throw new Error('IconButton needs a label');
  return (
    <button {...rest} type={type} aria-label={label} title={label} className={clsx('h-iconbtn', className)}>
      <span aria-hidden="true">{icon}</span>
      {badge && badge > 0 ? (
        <span className="h-iconbtn__badge" aria-hidden="true">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  );
}

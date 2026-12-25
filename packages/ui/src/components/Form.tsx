'use client';

import { useId, type InputHTMLAttributes, type SelectHTMLAttributes, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUI } from './UIProvider.tsx';

interface FieldShellProps {
  label: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  id: string;
  children: ReactNode;
}

function FieldShell({ label, hint, error, required, id, children }: FieldShellProps) {
  const { t } = useUI();
  return (
    <div className={clsx('h-field', error ? 'h-field--error' : null)}>
      <label className="h-field__label" htmlFor={id}>
        {label}
        <span className="h-field__req">{required ? ` · ${t('field.required')}` : ''}</span>
      </label>
      {children}
      {hint && !error ? <p id={`${id}-hint`} className="h-field__hint">{hint}</p> : null}
      {error ? (
        <p id={`${id}-error`} className="h-field__error" role="alert">
          <span aria-hidden="true">✕ </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  hint?: ReactNode;
  error?: ReactNode;
  /** Right-aligned tabular figures for amounts and codes. */
  numeric?: boolean;
}

export function TextField({ label, hint, error, required, numeric, className, ...rest }: TextFieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} id={id}>
      <input
        {...rest}
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={clsx('h-input', numeric && 'h-input--numeric', className)}
        // Password managers and paste are always allowed (WCAG 2.2 accessible authentication)
        onPaste={rest.onPaste}
      />
    </FieldShell>
  );
}

export interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  label: string;
  hint?: ReactNode;
  error?: ReactNode;
  options: readonly { value: string; label: string; disabled?: boolean }[];
}

export function SelectField({ label, hint, error, required, options, className, ...rest }: SelectFieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} id={id}>
      <select
        {...rest}
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={clsx('h-input', 'h-select', className)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

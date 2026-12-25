'use client';

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUI } from './UIProvider.tsx';

export interface TabItem {
  id: string;
  label: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

/**
 * Accessible tabs (WAI-ARIA tabs pattern): one tab stop, arrow keys move,
 * Home/End jump, arrows flip in right-to-left layouts.
 */
export function Tabs({
  items,
  value,
  defaultValue,
  onChange,
  label,
}: {
  items: readonly TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Accessible name for the tab list. */
  label: string;
}) {
  const { dir } = useUI();
  const base = useId();
  const enabled = items.filter((i) => !i.disabled);
  const [inner, setInner] = useState(defaultValue ?? enabled[0]?.id);
  const current = value ?? inner;
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function select(id: string) {
    if (value === undefined) setInner(id);
    onChange?.(id);
    refs.current[id]?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const idx = enabled.findIndex((i) => i.id === current);
    if (idx < 0) return;
    const fwd = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let next: number | null = null;
    if (e.key === fwd) next = (idx + 1) % enabled.length;
    else if (e.key === back) next = (idx - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    if (next !== null) {
      e.preventDefault();
      select(enabled[next]!.id);
    }
  }

  const active = items.find((i) => i.id === current);
  return (
    <div className="h-tabs">
      <div role="tablist" aria-label={label} className="h-tabs__list" onKeyDown={onKey}>
        {items.map((it) => {
          const on = it.id === current;
          return (
            <button
              key={it.id}
              ref={(el: HTMLButtonElement | null) => {
                refs.current[it.id] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${it.id}`}
              aria-selected={on}
              aria-controls={`${base}-panel-${it.id}`}
              tabIndex={on ? 0 : -1}
              disabled={it.disabled}
              className={clsx('h-tab', on && 'h-tab--on')}
              onClick={() => select(it.id)}
            >
              {it.label}
            </button>
          );
        })}
      </div>
      {active ? (
        <div
          role="tabpanel"
          id={`${base}-panel-${active.id}`}
          aria-labelledby={`${base}-tab-${active.id}`}
          tabIndex={0}
          className="h-tabs__panel"
        >
          {active.content}
        </div>
      ) : null}
    </div>
  );
}

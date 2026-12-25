'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { t as translate, dirFor, setContentOverrides, type Locale, type MessageKey, type ContentOverrides } from '../i18n/index.ts';

export type Theme = 'dark' | 'light';

interface UIContextValue {
  theme: Theme;
  locale: Locale;
  dir: 'ltr' | 'rtl';
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const UIContext = createContext<UIContextValue>({
  theme: 'dark',
  locale: 'en',
  dir: 'ltr',
  t: (key, vars) => translate('en', key, vars),
});

export function useUI(): UIContextValue {
  return useContext(UIContext);
}

/**
 * Sets theme, language and direction for everything inside it.
 * `dir` can be forced (e.g. to test right-to-left layouts).
 */
export function UIProvider({
  theme = 'dark',
  locale = 'en',
  dir,
  overrides,
  children,
}: {
  theme?: Theme;
  locale?: Locale;
  dir?: 'ltr' | 'rtl';
  /** Texts changed in the Admin CMS (only the changed ones). */
  overrides?: ContentOverrides;
  children: ReactNode;
}) {
  // Set before children render, so every t() below (server render and browser) sees the same content.
  setContentOverrides(overrides);
  const stamp = overrides ? JSON.stringify(overrides) : '';
  const value = useMemo<UIContextValue>(() => {
    const d = dir ?? dirFor(locale);
    return { theme, locale, dir: d, t: (key, vars) => translate(locale, key, vars) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, locale, dir, stamp]);
  return (
    <UIContext.Provider value={value}>
      <div className="h-root" data-theme={theme} dir={value.dir} lang={locale}>
        {children}
      </div>
    </UIContext.Provider>
  );
}

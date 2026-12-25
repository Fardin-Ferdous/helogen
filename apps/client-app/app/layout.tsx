import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { UIProvider, t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { liveContent } from '@/lib/content';
import './tokens.css';
import '@helogen/ui/styles.css';
import './globals.css';
import '@helogen/ui/trader.css';
import '@helogen/ui/slate.css';
import { fontClasses } from './fonts';
import { TraderFx } from './fx/trader-fx';
import { ClientNav } from './fx/client-nav';
import { lookFlags } from '@/lib/look';
import { siteView } from '@/lib/site-config';
import { designOutput } from '@helogen/content';
import { LiveConfig } from './fx/live-config';

// The site name comes from the Admin CMS (brand texts), so a rename shows in every tab title too.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await currentLocale();
  const site = t(locale, 'brand.site');
  return { title: { default: site, template: `%s · ${site}` }, description: `${site} — ${t(locale, 'brand.tagline')}`, robots: { index: false, follow: false } };
}

export const viewport: Viewport = {
  themeColor: '#0C0D0F',
  colorScheme: 'dark',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the nonce makes every page render dynamically with a fresh CSP nonce.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const locale = await currentLocale();
  const overrides = await liveContent();
  // One theme only: dark (owner, 2026-12-08). An old hx_theme cookie is ignored.
  const theme = 'dark' as const;
  // Look published in the staff panel's Design Studio: only checked custom properties, in a nonce'd style tag.
  // Nothing published = no CSS = the shipped look.
  const site = await siteView();
  const design = designOutput(site.design);
  return (
    <html lang={locale} data-theme={theme} data-brand="trader" data-motion={design.attrs.motion} data-hover={design.attrs.hover} className={fontClasses} suppressHydrationWarning>
      {/* Browser extensions (e.g. a colour picker adding cz-shortcut-listen) write attributes on <body> before React
          loads; this only ignores attribute differences on <body> itself, not inside the page. */}
      <body data-nonce-present={nonce ? 'true' : 'false'} suppressHydrationWarning>
        {design.css ? <style nonce={nonce} id="site-design">{design.css}</style> : null}
        <UIProvider locale={locale} theme={theme} overrides={overrides}>
          <TraderFx />
          <LiveConfig stamp={site.stamp} />
          {lookFlags().isOn('site.fast_nav') ? <ClientNav /> : null}
          {children}
        </UIProvider>
      </body>
    </html>
  );
}

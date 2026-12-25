import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { UIProvider, t } from '@helogen/ui';
import { liveContent } from '@/lib/content';
import { portalName } from '@/lib/session';
import './tokens.css';
import '@helogen/ui/styles.css';
import '@helogen/ui/trader.css';
// The trader dashboard's slate look (shared file): every staff portal wears it (owner, 2026-12-15).
import '@helogen/ui/slate.css';
import './globals.css';
import { fontClasses } from './fonts';
import { staffSite } from '@/lib/site-config';
import { designOutput } from '@helogen/content';
import { LiveConfig } from './components/live-config';

export async function generateMetadata(): Promise<Metadata> {
  await liveContent();
  const portal = await portalName();
  const name = portal ? `Helogen ${portal}` : t('en', 'brand.admin');
  return { title: { default: name, template: `%s · ${name}` }, description: `${name} panel`, robots: { index: false, follow: false } };
}

export const viewport: Viewport = { themeColor: '#232A35', colorScheme: 'dark' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the nonce makes every page render dynamically with a fresh CSP nonce.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const overrides = await liveContent();
  // This panel's look from the Design Studio (checked custom properties only; nothing published = shipped look).
  const site = await staffSite();
  const design = designOutput(site.design);
  return (
    <html lang="en" data-theme="dark" data-brand="trader" data-motion={design.attrs.motion} data-hover={design.attrs.hover} className={fontClasses} suppressHydrationWarning>
      <body data-nonce-present={nonce ? 'true' : 'false'}>
        {design.css ? <style nonce={nonce} id="site-design">{design.css}</style> : null}
        <UIProvider locale="en" theme="dark" overrides={overrides}><LiveConfig stamp={site.stamp} />{children}</UIProvider>
      </body>
    </html>
  );
}

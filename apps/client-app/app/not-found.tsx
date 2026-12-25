import type { Metadata } from 'next';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';

export const metadata: Metadata = { title: 'Page not found' };

// One page for "does not exist" and "not yours": both look the same, so nothing leaks.
export default async function NotFound() {
  const locale = await currentLocale();
  return (
    <main className="auth">
      <div className="auth__card">
        <a className="auth__brand" href="/accounts"><span className="mark" aria-hidden="true" /> {t(locale, 'brand.site')}</a>
        <h1>{t(locale, 'nf.title')}</h1>
        <p className="auth__lead">{t(locale, 'nf.text')}</p>
        <a className="h-btn h-btn--primary h-btn--lg h-btn--full" href="/accounts">{t(locale, 'nf.home')}</a>
      </div>
    </main>
  );
}

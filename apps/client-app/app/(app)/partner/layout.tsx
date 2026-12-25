import type { ReactNode } from 'react';
import { t } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { partnerOrLeave } from '@/lib/support';

// The partner area: its own section and tabs. Convenience only — every page checks again itself.
export default async function PartnerLayout({ children }: { children: ReactNode }) {
  const { user } = await requireUser();
  await partnerOrLeave(user.id);
  const locale = await currentLocale();
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'pt.title')}</h1><p>{t(locale, 'pt.lead')}</p></header>
      <nav className="h-tabs__list" aria-label={t(locale, 'pt.title')}>
        <a className="h-tab tab-link" href="/partner">{t(locale, 'pt.tab.overview')}</a>
        <a className="h-tab tab-link" href="/partner/clients">{t(locale, 'pt.tab.clients')}</a>
        <a className="h-tab tab-link" href="/partner/commission">{t(locale, 'pt.tab.commission')}</a>
        <a className="h-tab tab-link" href="/partner/marketing">{t(locale, 'pt.tab.marketing')}</a>
      </nav>
      {children}
    </div>
  );
}

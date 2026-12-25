import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { TransferForm } from '../money-forms';
import { newRequestKey, toOptions, selectedAccount, type PageSearch } from '../money-page';
import { PausedNotice } from '../paused-notice';

export const metadata: Metadata = { title: 'Transfer' };

export default async function TransferPage({ searchParams }: { searchParams: PageSearch }) {
  const { actor, moneyActor } = await requireMoneyActor();
  const locale = await currentLocale();
  const accs = (await money()) ? await moneyAccounts(moneyActor, actor) : null;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'tr.title')}</h1><p>{t(locale, 'tr.lead')}</p></header>
      <PausedNotice kind="pause_transfers" locale={locale} />
      {!accs ? <Banner tone="error" title={t(locale, 'money.needDb')} />
        : accs.length < 2 ? (
          <Card><div className="stack"><Banner tone="info" title={t(locale, 'tr.needTwo')} /><div><a className="h-btn h-btn--primary h-btn--md" href="/accounts/new">{t(locale, 'tr.open')}</a></div></div></Card>
        ) : <Card><TransferForm selected={await selectedAccount(accs, searchParams)} accounts={toOptions(accs, t(locale, 'money.wallet'))} requestKey={newRequestKey()} /></Card>}
    </div>
  );
}

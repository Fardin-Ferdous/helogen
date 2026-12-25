import type { Metadata } from 'next';
import { t, Card } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { NewTicketForm } from '../forms';

export const metadata: Metadata = { title: 'New support request' };

export default async function NewTicketPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const locale = await currentLocale();
  const sp = await searchParams;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'sup.new.title')}</h1><p>{t(locale, 'sup.new.lead')}</p></header>
      <Card><NewTicketForm category={typeof sp.category === 'string' ? sp.category : undefined} /></Card>
      <p><a className="link" href="/support">{t(locale, 'sup.back')}</a></p>
    </div>
  );
}

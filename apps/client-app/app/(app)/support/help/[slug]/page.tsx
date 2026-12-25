import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card } from '@helogen/ui';
import { kbArticle, type KbLocale } from '@helogen/support';
import { requireUser, currentLocale } from '@/lib/session';

export const metadata: Metadata = { title: 'Help' };

export default async function HelpArticle({ params }: { params: Promise<{ slug: string }> }) {
  await requireUser();
  const locale = (await currentLocale()) as KbLocale;
  const a = kbArticle((await params).slug);
  if (!a) notFound();
  return (
    <div className="page">
      <header className="page__head"><h1>{a.title[locale]}</h1><p>{a.summary[locale]}</p></header>
      <Card>
        <div className="article">{a.body[locale].map((p, i) => <p key={i}>{p}</p>)}</div>
        {a.related ? <a className="h-btn h-btn--secondary h-btn--lg" href={a.related}>{t(locale, 'sup.help.goThere')}</a> : null}
      </Card>
      <p className="row"><a className="link" href="/support">{t(locale, 'sup.back')}</a> · <a className="link" href={`/support/new?category=${a.category === 'money' ? 'deposit' : a.category === 'verify' ? 'verification' : a.category === 'social' ? 'copy' : a.category === 'partners' ? 'partner' : 'account'}`}>{t(locale, 'sup.help.stillNeed')}</a></p>
    </div>
  );
}

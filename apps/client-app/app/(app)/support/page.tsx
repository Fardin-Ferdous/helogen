import type { Metadata } from 'next';
import { t, Card, Banner, StateView, formatDateTime } from '@helogen/ui';
import { searchKb, type KbLocale } from '@helogen/support';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { TicketStatus } from './shared';

export const metadata: Metadata = { title: 'Support' };
type Search = Record<string, string | string[] | undefined>;

export default async function SupportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.slice(0, 80) : '';
  const s = await supportServices();
  const articles = searchKb(q, locale as KbLocale);
  const tickets = s ? await s.support.myTickets({ userId: user.id }) : [];
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'sup.title')}</h1><p>{t(locale, 'sup.lead')}</p></header>
      {!s ? <Banner tone="error" title={t(locale, 'money.needDb')} /> : null}

      <Card title={t(locale, 'sup.help.title')}>
        <form className="row kb-search" role="search" action="/support">
          <label className="sr-only" htmlFor="kb-q">{t(locale, 'sup.help.search')}</label>
          <input id="kb-q" className="h-input" type="search" name="q" defaultValue={q} maxLength={80} placeholder={t(locale, 'sup.help.search')} />
          <button className="h-btn h-btn--secondary h-btn--md" type="submit">{t(locale, 'sup.help.go')}</button>
        </form>
        {articles.length ? (
          <ul className="kb">
            {articles.map((a) => <li key={a.slug}><a href={`/support/help/${a.slug}`}><strong>{a.title[locale as KbLocale]}</strong><span className="small">{a.summary[locale as KbLocale]}</span></a></li>)}
          </ul>
        ) : <StateView state="empty" title={t(locale, 'sup.help.none')} />}
      </Card>

      <div className="grid-2">
        <Card title={t(locale, 'sup.chat.title')}>
          <p className="small">{t(locale, 'sup.chat.lead')}</p>
          <a className="h-btn h-btn--primary h-btn--lg" href="/support/chat">{t(locale, 'sup.chat.open')}</a>
        </Card>
        <Card title={t(locale, 'sup.new.title')}>
          <p className="small">{t(locale, 'sup.new.lead')}</p>
          <a className="h-btn h-btn--secondary h-btn--lg" href="/support/new">{t(locale, 'sup.new.open')}</a>
        </Card>
      </div>

      <Card title={t(locale, 'sup.mine')}>
        {!tickets.length ? <StateView state="empty" title={t(locale, 'sup.noTickets')} /> : (
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'sup.mine')}</caption>
              <thead><tr><th>{t(locale, 'sup.number')}</th><th>{t(locale, 'sup.subject')}</th><th>{t(locale, 'sup.category')}</th><th>{t(locale, 'sup.status')}</th><th>{t(locale, 'sup.updated')}</th></tr></thead>
              <tbody>
                {tickets.map((x) => (
                  <tr key={x.id}>
                    <td><a className="link" href={x.channel === 'chat' && x.status !== 'closed' ? '/support/chat' : `/support/${x.id}`}>{x.ref}</a></td>
                    <td>{x.channel === 'chat' ? `${t(locale, 'sup.chatLabel')}: ` : ''}{x.subject}</td>
                    <td>{t(locale, `sup.cat.${x.category}`)}</td>
                    <td><TicketStatus status={x.status} locale={locale} /></td>
                    <td>{formatDateTime(x.updatedAt, { locale })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="small">{t(locale, 'sup.pinNote')} <a className="link" href="/security">{t(locale, 'nav.security')}</a></p>
    </div>
  );
}

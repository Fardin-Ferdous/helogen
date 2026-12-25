import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card, Banner, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { ReplyForm, CloseTicketForm } from '../forms';
import { closeTicketAction } from '../actions';
import { TicketStatus } from '../shared';

export const metadata: Metadata = { title: 'Support request' };

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const s = await supportServices();
  const { id } = await params;
  const data = s ? await s.support.ticket({ userId: user.id }, id) : null;
  if (!data) notFound(); // not found, or someone else's — same answer
  const { ticket, messages } = data;
  return (
    <div className="page">
      <header className="page__head">
        <h1>{ticket.subject}</h1>
        <p className="row">{ticket.ref} · {t(locale, `sup.cat.${ticket.category}`)} · <TicketStatus status={ticket.status} locale={locale} /></p>
      </header>
      <Card>
        <ol className="thread" aria-label={t(locale, 'sup.messages')}>
          {messages.map((m) => (
            <li key={m.id} className={`thread__msg${m.author === 'customer' ? ' thread__msg--me' : ''}`}>
              <div className="thread__meta"><strong>{m.author === 'customer' ? t(locale, 'sup.you') : t(locale, 'sup.team')}</strong><time dateTime={m.createdAt.toISOString()}>{formatDateTime(m.createdAt, { locale })}</time></div>
              <div className="thread__body">{m.body}</div>
            </li>
          ))}
        </ol>
      </Card>
      {ticket.status === 'closed' ? (
        <Banner tone="info" title={t(locale, 'sup.closedNote')}><a className="link" href="/support/new">{t(locale, 'sup.new.open')}</a></Banner>
      ) : (
        <Card>
          <ReplyForm id={ticket.id} />
          <div className="row"><CloseTicketForm id={ticket.id} action={closeTicketAction} /></div>
        </Card>
      )}
      <p><a className="link" href="/support">{t(locale, 'sup.back')}</a></p>
    </div>
  );
}

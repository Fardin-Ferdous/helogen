import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { ChatBox } from '../forms';
import { endChatAction } from '../actions';

export const metadata: Metadata = { title: 'Live chat' };

export default async function ChatPage() {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const s = await supportServices();
  const c = s ? await s.support.chat({ userId: user.id }) : null;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'sup.chat.title')}</h1><p>{t(locale, 'sup.chat.lead')}</p></header>
      {!s ? <Banner tone="error" title={t(locale, 'money.needDb')} /> : (
        <Card>
          <p className="small">{t(locale, 'sup.privacyHint')}</p>
          <ChatBox open={!!c} end={endChatAction} initial={(c?.messages ?? []).map((m) => ({ id: m.id, author: m.author, body: m.body, at: m.createdAt.toISOString() }))} />
        </Card>
      )}
      <p><a className="link" href="/support">{t(locale, 'sup.back')}</a></p>
    </div>
  );
}

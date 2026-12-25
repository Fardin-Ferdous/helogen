import type { Metadata } from 'next';
import { t, Card, Banner, Money, StatusPill, StateView, formatDateTime } from '@helogen/ui';
import { GROWTH_RULES } from '@helogen/support';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { env } from '@/lib/env';
import { CopyLink, ApplyForm } from './forms';

export const metadata: Metadata = { title: 'Invite & partners' };
const TONE = { waiting: 'neutral', held: 'pending', paid: 'success', not_eligible: 'error', checking: 'info' } as const;

export default async function ReferralPage() {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const s = await supportServices();
  const head = <header className="page__head"><h1>{t(locale, 'ref.title')}</h1><p>{t(locale, 'ref.lead', { reward: '20 USD', min: '100 USD', days: GROWTH_RULES.holdDays })}</p></header>;
  if (!s) return <div className="page">{head}<Banner tone="error" title={t(locale, 'money.needDb')} /></div>;
  const code = await s.growth.inviteCode(user.id);
  const link = `${env.WEB_ORIGIN}/signup?ref=${code}`;
  const mine = await s.growth.myInvites(user.id);
  const partner = await s.growth.partnerStatus(user.id);
  return (
    <div className="page">
      {head}
      <Card title={t(locale, 'ref.yourCode')}>
        <p className="invite-code">{code}</p>
        <CopyLink link={link} />
        <p className="small">{t(locale, 'ref.rules')}</p>
      </Card>
      <div className="grid-2">
        <Card title={t(locale, 'ref.held')}><Money minor={mine.heldMinor} currency="USD" size="lg" /><p className="small">{t(locale, 'ref.heldNote', { days: GROWTH_RULES.holdDays })}</p></Card>
        <Card title={t(locale, 'ref.paid')}><Money minor={mine.paidMinor} currency="USD" size="lg" /></Card>
      </div>
      <Card title={t(locale, 'ref.friends')}>
        {!mine.friends.length ? <StateView state="empty" title={t(locale, 'ref.noFriends')} /> : (
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'ref.friends')}</caption>
              <thead><tr><th>{t(locale, 'ref.friend')}</th><th>{t(locale, 'ref.joined')}</th><th>{t(locale, 'sup.status')}</th><th className="num">{t(locale, 'ref.reward')}</th><th>{t(locale, 'ref.paidOn')}</th></tr></thead>
              <tbody>
                {mine.friends.map((f) => (
                  <tr key={f.n}>
                    <td>{t(locale, 'ref.friendN', { n: f.n })}</td>
                    <td>{formatDateTime(f.joinedAt, { locale })}</td>
                    <td><StatusPill tone={TONE[f.status]}>{t(locale, `ref.st.${f.status}`)}</StatusPill></td>
                    <td className="num">{f.rewardMinor !== null && f.currency ? <Money minor={f.rewardMinor} currency={f.currency} /> : '—'}</td>
                    <td>{f.releaseAt ? formatDateTime(f.releaseAt, { locale }) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small">{t(locale, 'ref.notEligibleNote')}</p>
      </Card>
      <Card title={t(locale, 'ref.partner.title')}>
        <p className="small">{t(locale, 'ref.partner.lead')}</p>
        {!partner ? <ApplyForm />
          : partner.status === 'active' ? <a className="h-btn h-btn--primary h-btn--lg" href="/partner">{t(locale, 'ref.partner.open')}</a>
          : <Banner tone={partner.status === 'applied' ? 'pending' : 'info'} title={t(locale, `ref.partner.st.${partner.status}`)} />}
      </Card>
    </div>
  );
}

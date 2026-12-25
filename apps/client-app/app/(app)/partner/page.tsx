import type { Metadata } from 'next';
import { t, Card, Money, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { partnerOrLeave } from '@/lib/support';
import { env } from '@/lib/env';
import { CopyLink } from '../referral/forms';

export const metadata: Metadata = { title: 'Partner area' };

export default async function PartnerOverview() {
  const { user } = await requireUser();
  const { growth } = await partnerOrLeave(user.id);
  const locale = await currentLocale();
  const s = await growth.partnerSummary(user.id);
  return (
    <>
      <Card title={t(locale, 'pt.link')}>
        <p className="invite-code">{s.code}</p>
        <CopyLink link={`${env.WEB_ORIGIN}/signup?ref=${s.code}`} />
        <p className="small">{t(locale, 'pt.rate', { rate: (Number(s.rateMinorPerLot) / 100).toFixed(2) })}</p>
      </Card>
      <div className="grid-2">
        <Card title={t(locale, 'pt.clients')}><p className="h-money--lg">{s.activeClients}</p><p className="small">{t(locale, 'pt.clientsNote', { all: s.clients })}</p></Card>
        <Card title={t(locale, 'pt.lots30')}><p className="h-money--lg">{s.lots30d}</p></Card>
        <Card title={t(locale, 'pt.held')}><Money minor={s.heldMinor} currency="USD" size="lg" /><p className="small">{s.nextRelease ? t(locale, 'pt.next', { date: formatDateTime(s.nextRelease, { locale }) }) : t(locale, 'pt.heldNote')}</p></Card>
        <Card title={t(locale, 'pt.paid')}><Money minor={s.paidMinor} currency="USD" size="lg" /></Card>
      </div>
      <p className="small">{t(locale, 'pt.privacy')}</p>
    </>
  );
}

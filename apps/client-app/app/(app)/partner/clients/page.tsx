import type { Metadata } from 'next';
import { t, Card, Money, StatusPill, StateView, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { partnerOrLeave } from '@/lib/support';

export const metadata: Metadata = { title: 'Partner clients' };
const TONE = { active: 'success', not_eligible: 'error', checking: 'info' } as const;

export default async function PartnerClients() {
  const { user } = await requireUser();
  const { growth } = await partnerOrLeave(user.id);
  const locale = await currentLocale();
  const list = await growth.partnerClients(user.id);
  return (
    <Card title={t(locale, 'pt.tab.clients')}>
      {!list.length ? <StateView state="empty" title={t(locale, 'pt.noClients')} /> : (
        <div className="h-table-wrap">
          <table className="h-table">
            <caption className="sr-only">{t(locale, 'pt.tab.clients')}</caption>
            <thead><tr><th>{t(locale, 'pt.client')}</th><th>{t(locale, 'ref.joined')}</th><th>{t(locale, 'pt.country')}</th><th>{t(locale, 'sup.status')}</th><th className="num">{t(locale, 'pt.lots30')}</th><th className="num">{t(locale, 'pt.commission')}</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.client}>
                  <td className="mono">{c.client}</td>
                  <td>{formatDateTime(c.joinedAt, { locale })}</td>
                  <td>{c.country}</td>
                  <td><StatusPill tone={TONE[c.status]}>{t(locale, `pt.st.${c.status}`)}</StatusPill></td>
                  <td className="num">{c.lots30d}</td>
                  <td className="num"><Money minor={c.commissionMinor} currency="USD" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small">{t(locale, 'pt.privacy')}</p>
    </Card>
  );
}

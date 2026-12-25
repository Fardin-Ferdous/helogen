import type { Metadata } from 'next';
import { t, Card, Money, StatusPill, StateView, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { partnerOrLeave } from '@/lib/support';

export const metadata: Metadata = { title: 'Partner commission' };
const TONE = { held: 'pending', paid: 'success', blocked: 'error' } as const;

export default async function PartnerCommission() {
  const { user } = await requireUser();
  const { growth } = await partnerOrLeave(user.id);
  const locale = await currentLocale();
  const list = await growth.partnerCommissions(user.id);
  return (
    <Card title={t(locale, 'pt.tab.commission')}>
      {!list.length ? <StateView state="empty" title={t(locale, 'pt.noCommission')} /> : (
        <div className="h-table-wrap">
          <table className="h-table">
            <caption className="sr-only">{t(locale, 'pt.tab.commission')}</caption>
            <thead><tr><th>{t(locale, 'pt.date')}</th><th>{t(locale, 'pt.client')}</th><th className="num">{t(locale, 'pt.lots')}</th><th className="num">{t(locale, 'pt.commission')}</th><th>{t(locale, 'sup.status')}</th><th>{t(locale, 'pt.release')}</th></tr></thead>
            <tbody>
              {list.map((c, i) => (
                <tr key={i}>
                  <td>{formatDateTime(c.createdAt, { locale })}</td>
                  <td className="mono">{c.client}</td>
                  <td className="num">{c.lots}</td>
                  <td className="num"><Money minor={c.amountMinor} currency="USD" /></td>
                  <td><StatusPill tone={TONE[c.status as keyof typeof TONE] ?? 'neutral'}>{t(locale, `pt.cst.${c.status === 'paid' ? 'paid' : c.status === 'blocked' ? 'blocked' : 'held'}`)}</StatusPill></td>
                  <td>{c.paidAt ? formatDateTime(c.paidAt, { locale }) : formatDateTime(c.releaseAt, { locale })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

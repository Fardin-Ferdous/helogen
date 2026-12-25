import type { Metadata } from 'next';
import { t, Card, StatusPill, StateView, Banner, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { partnerOrLeave } from '@/lib/support';
import { controls } from '@/lib/controls';
import { env } from '@/lib/env';
import { CopyLink } from '../../referral/forms';
import { NewCampaignForm, ArchiveButton } from './forms';
import { archiveCampaignAction } from './actions';

export const metadata: Metadata = { title: 'Partner marketing' };

export default async function PartnerMarketing() {
  const { user } = await requireUser();
  const { marketing } = await partnerOrLeave(user.id);
  const locale = await currentLocale();
  if (!controls().flags.isOn('partners.marketing')) return <Banner tone="info" title={t(locale, 'mk.off')} />;
  const [links, materials] = await Promise.all([marketing.campaigns(user.id), marketing.assets({ activeOnly: true })]);
  return (
    <>
      <Card title={t(locale, 'mk.links')}>
        <p className="small">{t(locale, 'mk.linksLead')}</p>
        <NewCampaignForm />
        {!links.length ? <StateView state="empty" title={t(locale, 'mk.noLinks')} /> : (
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'mk.links')}</caption>
              <thead><tr><th>{t(locale, 'mk.name')}</th><th>{t(locale, 'pt.link')}</th><th className="num">{t(locale, 'mk.clicks')}</th><th className="num">{t(locale, 'mk.visitors')}</th><th className="num">{t(locale, 'mk.signups')}</th><th className="num">{t(locale, 'mk.depositors')}</th><th></th></tr></thead>
              <tbody>
                {links.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}<br /><span className="small">{formatDateTime(c.createdAt, { locale })}</span></td>
                    <td>{c.status === 'active' ? <CopyLink link={`${env.WEB_ORIGIN}/r/${c.code}`} /> : <StatusPill tone="neutral">{t(locale, 'mk.archived')}</StatusPill>}</td>
                    <td className="num">{c.clicks}</td>
                    <td className="num">{c.visitors}</td>
                    <td className="num">{c.signups}</td>
                    <td className="num">{c.depositors}</td>
                    <td>{c.status === 'active' ? <form action={archiveCampaignAction}><input type="hidden" name="id" value={c.id} /><ArchiveButton label={t(locale, 'mk.archive')} /></form> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small">{t(locale, 'mk.privacy')}</p>
      </Card>
      <Card title={t(locale, 'mk.materials')}>
        {!materials.length ? <StateView state="empty" title={t(locale, 'mk.noMaterials')} /> : (
          <div className="stack">
            {materials.map((a) => a.kind === 'banner' ? (
              <div key={a.id} className="row">
                <span>{a.title} <span className="small">{a.width} × {a.height}</span></span>
                <a className="h-btn h-btn--secondary h-btn--md" href={`/api/partner-materials/${a.id}`} download>{t(locale, 'mk.download')}</a>
              </div>
            ) : (
              <div key={a.id}>
                <p><strong>{a.title}</strong></p>
                <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

import type { Metadata } from 'next';
import { t, Card } from '@helogen/ui';
import { currentLocale, currentTerminal, requireUser } from '@/lib/session';
import { SettingsForm } from './form';
import { SecuritySection } from './security-section';
import { identity } from '@/lib/identity';
import { lookFlags } from '@/lib/look';
import './settings.css';
import { maskEmail } from '@/lib/mask-email';
import { avatarMeta } from '@/lib/avatar';
import { ProfilePhoto } from '../accounts/profile-photo';


export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const sess = await requireUser();
  const locale = await currentLocale();
  const showSec = lookFlags().isOn('settings.security');
  const o = showSec ? await (await identity()).securityOverview(sess.user, sess.session.id) : null;
  // Profile photo above Security (owner, 2026-12-15): the same photo and Change photo dialog as on My accounts.
  const photoOn = lookFlags().isOn('profile.photo');
  const photo = photoOn ? await avatarMeta(sess.user.id).catch(() => null) : null;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'set.title')}</h1><p>{t(locale, 'set.lead')}</p></header>
      <Card><SettingsForm locale={locale} terminal={await currentTerminal()} /></Card>
      {photoOn ? (
        <section className="ss ss-photo" aria-labelledby="ssp-title">
          <h2 id="ssp-title" className="ss-h1">{t(locale, 'prof.photo.title')}</h2>
          <p className="ss-lead">{t(locale, 'prof.photo.lead')}</p>
          <div className="ss-box ss-photo__box"><ProfilePhoto startVersion={photo?.version ?? null} compact /></div>
        </section>
      ) : null}
      {o ? <SecuritySection login={maskEmail(sess.user.email)} twoStep={o.totp ? 'app' : 'off'} otherSessions={o.sessions.filter((x) => !x.current).length} /> : null}
    </div>
  );
}

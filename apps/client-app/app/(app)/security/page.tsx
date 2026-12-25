import type { Metadata } from 'next';
import { t, Card, Banner, StatusPill, formatDateTime } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { identity } from '@/lib/identity';
import { ReauthForm, TotpSetup, AddPasskey, PhishCodeForm, ChangePasswordForm, NewCodesButton } from './forms';
import { logoutOthersAction, removePasskeyAction, unlinkGoogleAction } from './actions';
import { google } from '@/lib/google';
import type { MessageKey } from '@helogen/ui';

const GOOGLE_NOTE: Record<string, [MessageKey, 'success' | 'error' | 'info']> = {
  linked: ['sec.google.linked', 'success'], removed: ['sec.google.removed', 'success'], taken: ['sec.google.taken', 'error'],
  notlinked: ['sec.google.notlinked', 'error'], notyours: ['sec.google.notyours', 'error'], reauth: ['sec.google.needConfirm', 'info'],
  failed: ['auth.google.failed', 'error'], cancelled: ['auth.google.cancelled', 'info'],
};
import { PinForm } from '../support/forms';
import { supportServices } from '@/lib/support';

export const metadata: Metadata = { title: 'Security' };

export default async function SecurityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sess = await requireUser();
  const locale = await currentLocale();
  const svc = await identity();
  const o = await svc.securityOverview(sess.user, sess.session.id);
  const fresh = svc.hasRecentReauth(sess.session);
  const sup = await supportServices();
  const pin = sup ? await sup.support.pinStatus({ userId: sess.user.id }) : null;
  const when = (d: Date) => formatDateTime(d, { locale });
  const g = google();
  const linked = await svc.googleConnected(sess.user.id);
  const gq = (await searchParams).google;
  const note = typeof gq === 'string' ? GOOGLE_NOTE[gq] : undefined;

  return (
    <div className="page">
      <header className="page__head">
        <h1>{t(locale, 'sec.title')}</h1>
        <p>{t(locale, 'sec.lead')}</p>
      </header>

      {o.withdrawalLockedUntil ? <Banner tone="pending" title={t(locale, 'sec.lock', { time: when(o.withdrawalLockedUntil) })} /> : null}

      {!fresh ? (
        <Card title={t(locale, 'sec.confirm.title')}>
          <p className="small">{t(locale, 'sec.confirm.lead')}</p>
          <ReauthForm useCode={o.totp} />
          {linked && !o.totp && g ? <p className="small"><a className="link" href="/api/auth/google/start?intent=reauth&next=/security">{t(locale, 'sec.google.confirmWith')}</a></p> : null}
        </Card>
      ) : null}

      {note ? <Banner tone={note[1]} title={t(locale, note[0])} /> : null}
      {g ? (
        <Card title={t(locale, 'sec.google.title')} actions={<StatusPill tone={linked ? 'success' : 'neutral'}>{linked ? 'Google' : '—'}</StatusPill>}>
          <>
            <p className="small">{linked ? t(locale, 'sec.google.on', { email: linked.email }) : t(locale, 'sec.google.off')}</p>
            {linked ? (fresh ? <form action={unlinkGoogleAction}><button type="submit" className="h-btn h-btn--danger h-btn--md">{t(locale, 'sec.google.remove')}</button></form> : null)
              : fresh ? <a className="h-btn h-btn--secondary h-btn--md" href="/api/auth/google/start?intent=link&next=/security">{t(locale, 'sec.google.connect')}</a>
              : <p className="small">{t(locale, 'sec.google.needConfirm')}</p>}
          </>
        </Card>
      ) : null}

      <div id="two-step" />
      <Card title={t(locale, 'sec.totp.title')} actions={<StatusPill tone={o.totp ? 'success' : 'neutral'}>{t(locale, o.totp ? 'sec.totp.on' : 'sec.totp.off')}</StatusPill>}>
        {o.totp ? (
          <div className="stack">
            <p className="small">{t(locale, 'sec.codes.left', { count: o.recoveryCodesLeft })}</p>
            {fresh ? <NewCodesButton /> : null}
          </div>
        ) : fresh ? <TotpSetup /> : <p className="small">{t(locale, 'home.secureText')}</p>}
      </Card>

      <Card title={t(locale, 'sec.passkeys.title')}>
        <p className="small">{t(locale, 'sec.passkeys.lead')}</p>
        {o.passkeys.length ? (
          <ul className="list">{o.passkeys.map((k) => <li key={k.id}>
                <span>{k.name}</span>
                <span className="row">
                  <span className="small">{k.lastUsedAt ? when(k.lastUsedAt) : '—'}</span>
                  {fresh ? <form action={removePasskeyAction}><input type="hidden" name="id" value={k.id} /><button type="submit" className="h-btn h-btn--danger h-btn--md">{t(locale, 'sec.passkeys.remove')}</button></form> : null}
                </span>
              </li>)}</ul>
        ) : <p className="small">{t(locale, 'sec.passkeys.none')}</p>}
        {fresh ? <AddPasskey /> : null}
      </Card>

      <div id="password" />
      <Card title={t(locale, 'sec.password.title')}>
        <ChangePasswordForm />
      </Card>

      <Card title={t(locale, 'sec.phish.title')}>
        <p className="small">{t(locale, 'sec.phish.lead')}</p>
        {fresh ? <PhishCodeForm current={sess.user.antiPhishingCode} /> : sess.user.antiPhishingCode ? <p className="secret">{sess.user.antiPhishingCode}</p> : null}
      </Card>

      {pin ? (
        <Card title={t(locale, 'sup.pin.title')} actions={<StatusPill tone={pin.set ? 'success' : 'neutral'}>{t(locale, pin.set ? 'sup.pin.on' : 'sup.pin.off')}</StatusPill>}>
          <p className="small">{t(locale, 'sup.pin.lead')}</p>
          {pin.lockedUntil ? <Banner tone="pending" title={t(locale, 'sup.pin.locked', { time: when(pin.lockedUntil) })} /> : null}
          {fresh ? <PinForm isSet={pin.set} /> : <p className="small">{t(locale, 'sup.pin.confirmFirst')}</p>}
          {pin.checks.length ? (
            <ul className="list" aria-label={t(locale, 'sup.pin.checks')}>
              {pin.checks.map((c, i) => <li key={i}><StatusPill tone={c.result === 'ok' ? 'success' : c.result === 'not_set' ? 'neutral' : 'error'}>{t(locale, `sup.pin.r.${c.result as 'ok' | 'wrong' | 'locked' | 'not_set'}`)}</StatusPill><span className="small">{when(c.at)}</span></li>)}
            </ul>
          ) : null}
        </Card>
      ) : null}

      <Card
        title={t(locale, 'sec.sessions.title')}
        actions={o.sessions.length > 1 ? <form action={logoutOthersAction}><button type="submit" className="h-btn h-btn--danger h-btn--md">{t(locale, 'sec.sessions.others')}</button></form> : null}
      >
        <ul className="list">
          {o.sessions.map((s) => (
            <li key={s.id}>
              <span>{s.userAgent?.slice(0, 80) ?? '—'} {s.current ? <StatusPill tone="info">{t(locale, 'sec.sessions.current')}</StatusPill> : null}</span>
              <span className="small">{s.ip ?? '—'} · {when(s.lastSeenAt)}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title={t(locale, 'sec.activity.title')}>
        <ul className="list">
          {o.events.map((e, i) => (
            <li key={i}>
              <StatusPill tone={e.result === 'success' || e.result === 'mfa_passed' ? 'success' : 'error'}>{t(locale, `event.${e.result}`)}</StatusPill>
              <span className="small">{e.ip ?? '—'} · {when(e.at)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

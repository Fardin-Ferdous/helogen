import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card, Money, StatusPill, formatDateTime } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { accounts, requireActorSession } from '@/lib/accounts';
import { ReauthForm } from '../../security/forms';
import { identity } from '@/lib/identity';
import { realOnly } from '@/lib/look';
import '../accounts.css';
import { RenameForm, LeverageForm, TradingPasswordForm, DemoBalanceForm, ArchiveForm } from './manage';

export const metadata: Metadata = { title: 'Account' };

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, session, actor } = await requireActorSession();
  const { id } = await params;
  const svc = await accounts();
  // Someone else's account and a missing one look the same: 404.
  const a = await svc.get(actor, id);
  // Demo accounts are not part of the dashboard while it is real-only (flag dashboard.real_only).
  if (!a || (a.kind === 'demo' && realOnly())) notFound();
  const locale = await currentLocale();
  const history = await svc.history(actor, a.id);
  const totpOn = (await (await identity()).securityOverview(user, session.id)).totp;
  const archived = a.status === 'archived';

  return (
    <div className="page">
      <header className="page__head">
        <a className="link small" href="/accounts">← {t(locale, 'acc.back')}</a>
        <h1>{a.nickname || a.type.name} <span className="num small">#{a.number}</span></h1>
        <p className="row">
          <StatusPill tone={archived ? 'neutral' : a.kind === 'real' ? 'success' : 'info'}>{t(locale, archived ? 'acc.badge.archived' : a.kind === 'real' ? 'acc.badge.real' : 'acc.badge.demo')}</StatusPill>
          <span>{a.type.name} · {a.platform.toUpperCase()} · {a.server}</span>
        </p>
      </header>

      <Card hero>
        <dl className="acct-facts">
          <div><dt>{t(locale, 'acc.balance')}</dt><dd><Money minor={a.balanceMinor} currency={a.currency} size="lg" /></dd></div>
          <div><dt>{t(locale, 'acc.leverage')}</dt><dd className="num">1:{a.leverage}</dd></div>
          <div><dt>{t(locale, 'acc.currency')}</dt><dd>{a.currency}</dd></div>
          <div><dt>{t(locale, 'acc.spread')}</dt><dd>{t(locale, 'acc.pips', { n: a.type.spreadFromPips })}</dd></div>
        </dl>
      </Card>

      <div id="rename" className="anchor"><Card title={t(locale, 'acc.act.rename')}><RenameForm id={a.id} nickname={a.nickname} /></Card></div>

      {!archived ? (<div id="leverage" className="anchor"><div id="trading-password" className="anchor">{
        actor.reauthOk ? (
          <>
            <Card title={t(locale, 'acc.act.leverage')}><LeverageForm id={a.id} leverage={a.leverage} options={[...a.type.leverageOptions]} /></Card>
            <Card title={t(locale, 'acc.act.password')}><TradingPasswordForm id={a.id} /></Card>
          </>
        ) : (
          <Card title={t(locale, 'sec.confirm.title')}>
            <p className="small">{t(locale, 'sec.confirm.lead')}</p>
            <ReauthForm useCode={totpOn} />
          </Card>
        )
      }</div></div>) : null}

      {a.kind === 'demo' && !archived ? <div id="demo-balance" className="anchor"><Card title={t(locale, 'acc.act.demoBalance')}><DemoBalanceForm id={a.id} /></Card></div> : null}

      <div id="archive" className="anchor"><Card title={t(locale, archived ? 'acc.act.reinstate' : 'acc.act.archive')}><ArchiveForm id={a.id} archived={archived} /></Card></div>

      <div id="history" className="anchor"><Card title={t(locale, 'acc.history')}>
        <ul className="list">
          {history.map((e, i) => (
            <li key={i}><span>{t(locale, `acc.ev.${e.action}`)}</span><span className="small">{formatDateTime(e.at, { locale })}</span></li>
          ))}
        </ul>
      </Card></div>
    </div>
  );
}

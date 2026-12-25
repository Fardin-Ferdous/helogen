import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { formatMinor } from '@helogen/money';
import { currentLocale } from '@/lib/session';
import { identity } from '@/lib/identity';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { ReauthForm } from '../security/forms';
import { WithdrawForm } from '../money-forms';
import { newRequestKey, toOptions, selectedAccount, type PageSearch } from '../money-page';
import { PausedNotice } from '../paused-notice';
import { KycNotice } from '../kyc-notice';
import { kyc } from '@/lib/kyc';
import { CATALOG, liveFor, usd, type CatalogEntry } from '@/lib/deposit-catalog';
import { applyMethods } from '@helogen/content';
import { siteTrader } from '@/lib/site-config';
import { PayLogo } from '../pay-logo';

export const metadata: Metadata = { title: 'Withdrawal' };

const lock = <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
const swap = <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3" /></svg>;

export default async function WithdrawPage({ searchParams }: { searchParams: PageSearch }) {
  const { user, session, actor, moneyActor } = await requireMoneyActor();
  // Read at the same time, not one after another (owner, 2026-12-13: slow pages).
  const [locale, m, accs, totp, k] = await Promise.all([
    currentLocale(), money(), moneyAccounts(moneyActor, actor),
    identity().then((s) => s.securityOverview(user, session.id)).then((o) => o.totp), kyc(),
  ]);
  const routes = m ? await m.money.withdrawalRoutes(moneyActor) : [];
  const verified = k ? (await k.kyc.allowance(user.id)).withdraw === 'ok' : true;
  // Method cards like the Deposit page (owner 2026-12-13): same logos and layout. A card is usable only when the
  // money service offers a withdrawal route for it (money goes back to a method used to deposit); the form below
  // and the service check everything again.
  const live = routes.map((r) => ({ id: r.route, name: r.name, asset: r.asset, network: r.network, min: '', max: r.availableMinor === null ? '' : formatMinor(r.availableMinor, r.currency), time: '' }));
  const card = (e: CatalogEntry) => {
    const hit = liveFor(e, live);
    const pill = !verified
      ? <a className="dep-pill dep-pill--lock" href="/verification">{lock}{t(locale, 'dep.c.verify')}</a>
      : hit ? <a className="dep-pill dep-pill--go" href="#wd-form">{t(locale, 'wd.c.use')}</a>
      : <a className="dep-pill" href="/deposit">{t(locale, 'wd.c.depositFirst')}</a>;
    return (
      <article key={e.id} className={`dep-card${hit && verified ? ' dep-card--live' : ''}`}>
        <PayLogo logo={e.logo} />
        <div className="dep-card__body">
          <div className="dep-card__head"><h3>{e.name}</h3>{pill}</div>
          <dl className="dep-card__facts">
            <dt>{t(locale, 'dep.c.time')}</dt><dd>{e.time}</dd>
            <dt>{t(locale, 'dep.c.fee')}</dt><dd>{e.feePct}</dd>
            <dt>{t(locale, 'dep.c.limits')}</dt><dd>{hit && hit.max ? t(locale, 'wd.available', { amount: hit.max }) : `${usd(e.minUsd)} - ${usd(e.maxUsd)} USD`}</dd>
          </dl>
        </div>
      </article>
    );
  };
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'wd.title')}</h1><p>{t(locale, 'wd.lead')}</p></header>
      <PausedNotice kind="pause_withdrawals" locale={locale} />
      <KycNotice userId={user.id} locale={locale} purpose="withdraw" />
      <div className="dep-grid">
        <article className="dep-card dep-card--live">
          <span className="dep-card__logo dep-brand dep-brand--swap" aria-hidden="true">{swap}</span>
          <div className="dep-card__body">
            <div className="dep-card__head"><h3>{t(locale, 'dep.c.between')}</h3><a className="dep-pill dep-pill--go" href="/transfer">{t(locale, 'dep.c.transfer')}</a></div>
            <dl className="dep-card__facts">
              <dt>{t(locale, 'dep.c.time')}</dt><dd>Instant - 1 day</dd>
              <dt>{t(locale, 'dep.c.fee')}</dt><dd>0%</dd>
              <dt>{t(locale, 'dep.c.limits')}</dt><dd>1 - 1,000,000 USD</dd>
            </dl>
          </div>
        </article>
      </div>
      <h2 className="dep-h2">{verified ? t(locale, 'dep.c.all') : t(locale, 'dep.c.needVerify')}</h2>
      <div className="dep-grid">{applyMethods(CATALOG, await siteTrader()).map(card)}</div>
      <h2 id="wd-form" className="dep-h2">{t(locale, 'wd.c.form')}</h2>
      {!m || !accs ? <Banner tone="error" title={t(locale, 'money.needDb')} /> : (
        <>
          {moneyActor.withdrawalLockedUntil ? <Banner tone="pending" title={t(locale, 'sec.lock', { time: moneyActor.withdrawalLockedUntil.toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB') })} /> : null}
          {!routes.length ? <Banner tone="info" title={t(locale, 'wd.noRoutes')} action={<a className="h-btn h-btn--secondary h-btn--md" href="/deposit">{t(locale, 'dep.title')}</a>} /> : !moneyActor.reauthOk ? (
            <Card title={t(locale, 'sec.confirm.title')}><p className="small">{t(locale, 'wd.confirm.lead')}</p><ReauthForm useCode={totp} /></Card>
          ) : (
            <Card>
              <WithdrawForm selected={await selectedAccount(accs, searchParams)} accounts={toOptions(accs, t(locale, 'money.wallet'))} requestKey={newRequestKey()}
                routes={routes.map((r) => ({ route: r.route, name: r.name, kind: r.kind, asset: r.asset, network: r.network, currency: r.currency, available: r.availableMinor === null ? null : formatMinor(r.availableMinor, r.currency), needsDestination: r.needsDestination }))} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

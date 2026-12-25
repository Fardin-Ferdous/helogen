import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { formatMinor } from '@helogen/money';
import { currentLocale } from '@/lib/session';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { kyc } from '@/lib/kyc';
import { CATALOG, liveFor, usd, type CatalogEntry } from '@/lib/deposit-catalog';
import { applyMethods } from '@helogen/content';
import { siteTrader } from '@/lib/site-config';
import { PayLogo } from '../pay-logo';
import { DepositForm } from '../money-forms';
import { newRequestKey, toOptions, selectedAccount, type PageSearch } from '../money-page';
import { PausedNotice } from '../paused-notice';
import { KycNotice } from '../kyc-notice';

export const metadata: Metadata = { title: 'Deposit' };

// Deposit page (owner 2026-12-13): every method he listed as a card with its logo, processing time, fee and limits.
// A card opens the deposit form only when a real, switched-on method matches it; otherwise "Coming soon". Before
// verification every card says "Verify profile" (the money service also refuses, so the pill only explains).
const lock = <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
const swap = <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3" /></svg>;

export default async function DepositPage({ searchParams }: { searchParams: PageSearch }) {
  const { user, actor, moneyActor } = await requireMoneyActor();
  // Read at the same time, not one after another (owner, 2026-12-13: the deposit page was slow).
  const [locale, m, accs, k, sp] = await Promise.all([currentLocale(), money(), moneyAccounts(moneyActor, actor), kyc(), searchParams]);
  const methods = m ? m.money.methods() : [];
  const verified = k ? (await k.kyc.allowance(user.id)).deposit === 'ok' : true;
  const options = methods.map((x) => ({ id: x.id, name: x.name, kind: x.kind, asset: x.asset ?? null, network: x.network ?? null, currencies: [...x.currencies], min: formatMinor(x.minMinor, 'USD'), max: formatMinor(x.maxMinor, 'USD'), time: x.processingTime }));
  const asked = typeof sp.method === 'string' && /^[a-z0-9_:-]{1,80}$/i.test(sp.method) ? sp.method : null;

  const card = (e: CatalogEntry) => {
    const live = liveFor(e, options);
    const pill = !verified
      ? <a className="dep-pill dep-pill--lock" href="/verification">{lock}{t(locale, 'dep.c.verify')}</a>
      : live ? <a className="dep-pill dep-pill--go" href={`/deposit?method=${encodeURIComponent(live.id)}#dep-form`}>{t(locale, 'dep.c.use')}</a>
      : <span className="dep-pill">{t(locale, 'dep.c.soon')}</span>;
    return (
      <article key={e.id} className={`dep-card${live && verified ? ' dep-card--live' : ''}`}>
        <PayLogo logo={e.logo} />
        <div className="dep-card__body">
          <div className="dep-card__head"><h3>{e.name}</h3>{pill}</div>
          <dl className="dep-card__facts">
            <dt>{t(locale, 'dep.c.time')}</dt><dd>{live ? live.time : e.time}</dd>
            <dt>{t(locale, 'dep.c.fee')}</dt><dd>{e.feePct}</dd>
            <dt>{t(locale, 'dep.c.limits')}</dt><dd>{live ? `${live.min} - ${live.max}` : `${usd(e.minUsd)} - ${usd(e.maxUsd)}`} USD</dd>
          </dl>
        </div>
      </article>
    );
  };

  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'dep.title')}</h1><p>{t(locale, 'dep.lead')}</p></header>
      <PausedNotice kind="pause_deposits" locale={locale} />
      <KycNotice userId={user.id} locale={locale} purpose="deposit" />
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
      <section id="dep-form" aria-labelledby="dep-form-h">
        <h2 id="dep-form-h" className="dep-h2">{t(locale, 'dep.c.form')}</h2>
        {!m || !accs ? <Banner tone="error" title={t(locale, 'money.needDb')} /> : !methods.length ? <Banner tone="info" title={t(locale, 'dep.noMethods')} /> : (
          <Card>
            <div className="stack">
              <DepositForm selected={await selectedAccount(accs, searchParams)} accounts={toOptions(accs, t(locale, 'money.wallet'))} methods={options} requestKey={newRequestKey()} chosen={asked} />
            </div>
          </Card>
        )}
      </section>
    </div>
  );
}

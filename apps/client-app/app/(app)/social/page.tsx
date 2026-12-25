import type { Metadata } from 'next';
import { t, Card, Banner, Money, StatusPill, StateView, type Locale } from '@helogen/ui';
import type { Investment, StrategyView } from '@helogen/social';
import { requireUser, currentLocale } from '@/lib/session';
import { social } from '@/lib/social';
import { CreateStrategyForm } from './forms';
import { pct, RiskPill } from './shared';

export const metadata: Metadata = { title: 'Social trading' };
type Search = Record<string, string | string[] | undefined>;
const TABS = ['browse', 'copies', 'mine'] as const;
type Tab = (typeof TABS)[number];

export default async function SocialPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as Tab) : 'browse';
  const s = await social();
  const head = <header className="page__head"><h1>{t(locale, 'soc.title')}</h1><p>{t(locale, 'soc.lead')}</p></header>;
  if (!s) return <div className="page">{head}<Banner tone="error" title={t(locale, 'money.needDb')} /></div>;
  const actor = { userId: user.id, emailVerified: user.emailVerifiedAt !== null };
  return (
    <div className="page">
      {head}
      <nav className="h-tabs__list" aria-label={t(locale, 'soc.tabs')}>
        {TABS.map((id) => <a key={id} className={`h-tab tab-link${id === tab ? ' h-tab--on' : ''}`} href={`/social?tab=${id}`} aria-current={id === tab ? 'page' : undefined}>{t(locale, `soc.tab.${id}`)}</a>)}
      </nav>
      {tab === 'browse' ? <Browse list={await s.listStrategies()} me={user.id} locale={locale} />
        : tab === 'copies' ? <Copies list={await s.myInvestments(actor)} locale={locale} />
        : <Mine data={await s.myStrategies(actor)} locale={locale} />}
    </div>
  );
}

function Browse({ list, me, locale }: { list: StrategyView[]; me: string; locale: Locale }) {
  return (
    <>
      <p className="small">{t(locale, 'soc.rankNote')}</p>
      {!list.length ? <StateView state="empty" title={t(locale, 'soc.noStrategies')} /> : (
        <Card>
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'soc.tab.browse')}</caption>
              <thead><tr><th>{t(locale, 'soc.strategy')}</th><th className="num">{t(locale, 'soc.return90')}</th><th>{t(locale, 'soc.riskScore')}</th><th className="num">{t(locale, 'soc.fee')}</th><th className="num">{t(locale, 'soc.investors')}</th><th className="num">{t(locale, 'soc.minInvestment')}</th><th /></tr></thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap"><strong>{x.name}</strong>{x.userId === me ? <> <StatusPill tone="info">{t(locale, 'soc.yours')}</StatusPill></> : null}</td>
                    <td className={`num ${x.stats.returnBp >= 0 ? 'h-money--up' : 'h-money--down'}`}>{pct(x.stats.returnBp)}</td>
                    <td><RiskPill score={x.stats.riskScore} locale={locale} /></td>
                    <td className="num">{x.commissionBp / 100}%</td>
                    <td className="num">{x.investors}</td>
                    <td className="num"><Money minor={x.minInvestmentMinor} currency={x.currency} /></td>
                    <td><a className="h-btn h-btn--secondary h-btn--md" href={`/social/${x.id}`}>{t(locale, 'soc.view')}</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

function Copies({ list, locale }: { list: Investment[]; locale: Locale }) {
  if (!list.length) return <StateView state="empty" title={t(locale, 'soc.noCopies')} message={t(locale, 'soc.noCopiesText')} action={<a className="h-btn h-btn--primary h-btn--md" href="/social">{t(locale, 'soc.tab.browse')}</a>} />;
  return (
    <Card>
      <div className="h-table-wrap">
        <table className="h-table">
          <caption className="sr-only">{t(locale, 'soc.tab.copies')}</caption>
          <thead><tr><th>{t(locale, 'soc.strategy')}</th><th className="num">{t(locale, 'soc.invested')}</th><th className="num">{t(locale, 'soc.valueOrReturned')}</th><th className="num">{t(locale, 'soc.result')}</th><th className="num">{t(locale, 'soc.feesPaid')}</th><th>{t(locale, 'soc.status')}</th><th /></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.strategyName}</strong></td>
                <td className="num"><Money minor={i.investedMinor} currency={i.currency} /></td>
                <td className="num"><Money minor={i.status === 'active' ? i.equityMinor : i.returnedMinor ?? 0n} currency={i.currency} /></td>
                <td className="num"><Money minor={(i.status === 'active' ? i.equityMinor : i.returnedMinor ?? 0n) - i.investedMinor} currency={i.currency} pnl /></td>
                <td className="num"><Money minor={i.feesMinor} currency={i.currency} /></td>
                <td><StatusPill tone={i.status === 'active' ? 'success' : 'neutral'}>{t(locale, i.status === 'active' ? 'soc.active' : `soc.closed.${i.closeReason ?? 'investor'}` as never)}</StatusPill></td>
                <td><a className="link" href={`/social/copies/${i.id}`}>{t(locale, 'soc.view')}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Mine({ data, locale }: { data: { strategies: StrategyView[]; fees: { currency: string; feeMinor: bigint }[]; eligible: { id: string; number: string; currency: string }[] }; locale: Locale }) {
  return (
    <>
      {data.strategies.length ? (
        <Card title={t(locale, 'soc.myStrategies')}>
          <div className="stack">
            {data.fees.length ? <p>{t(locale, 'soc.feesEarned')}: {data.fees.map((f) => <strong key={f.currency}><Money minor={f.feeMinor} currency={f.currency} /> </strong>)}</p> : null}
            <ul className="news-list">
              {data.strategies.map((x) => (
                <li key={x.id} className="news-item">
                  <span className="row"><strong>{x.name}</strong><StatusPill tone={x.status === 'active' ? 'success' : 'neutral'}>{t(locale, x.status === 'active' ? 'soc.open' : 'soc.closedStrategy')}</StatusPill>{!x.trackRecord && x.status === 'active' ? <StatusPill tone="pending">{t(locale, 'soc.newNoRecord')}</StatusPill> : null}</span>
                  <span className="small">{t(locale, 'soc.investors')}: {x.investors} · {t(locale, 'soc.fee')}: {x.commissionBp / 100}% · {t(locale, 'soc.return90')}: {pct(x.stats.returnBp)}</span>
                  <a className="link small" href={`/social/${x.id}`}>{t(locale, 'soc.view')}</a>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}
      <Card title={t(locale, 'soc.becomeProvider')}>
        <div className="stack">
          <p className="small">{t(locale, 'soc.providerNote')}</p>
          <CreateStrategyForm accounts={data.eligible.map((a) => ({ id: a.id, label: `#${a.number} · ${a.currency}` }))} />
        </div>
      </Card>
    </>
  );
}

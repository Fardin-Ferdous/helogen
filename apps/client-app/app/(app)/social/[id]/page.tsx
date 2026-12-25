import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import { t, Card, Banner, Money, StatusPill, LineChart } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { formatMinor } from '@helogen/money';
import { social } from '@/lib/social';
import { controls } from '@/lib/controls';
import { CopyForm } from '../forms';
import { closeStrategyAction } from '../actions';
import { pct, RiskPill } from '../shared';

export const metadata: Metadata = { title: 'Strategy' };

export default async function StrategyPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const s = await social();
  if (!s) notFound();
  const { id } = await params;
  const st = await s.strategy(id);
  if (!st) notFound();
  const own = st.userId === user.id;
  const paused = (await controls().paused('pause_copy_trading')) || (await controls().paused('read_only_mode'));
  let acc = 0n;
  const curve = (await s.strategyDays(st.id)).map((d) => ({ day: d.day, minor: (acc += d.netMinor).toString() }));
  const stats = st.stats;
  return (
    <div className="page">
      <a className="link small" href="/social">← {t(locale, 'soc.title')}</a>
      <header className="page__head">
        <h1>{st.name}</h1>
        <p className="row">
          <RiskPill score={stats.riskScore} locale={locale} />
          <StatusPill tone={st.status === 'active' ? 'success' : 'neutral'}>{t(locale, st.status === 'active' ? 'soc.open' : 'soc.closedStrategy')}</StatusPill>
          {!st.trackRecord && st.status === 'active' ? <StatusPill tone="pending">{t(locale, 'soc.newNoRecord')}</StatusPill> : null}
        </p>
        {st.description ? <p>{st.description}</p> : null}
      </header>
      <div className="kpi-grid">
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.return90')}</span><span className={`kpi__num ${stats.returnBp >= 0 ? 'h-money--up' : 'h-money--down'}`}>{pct(stats.returnBp)}</span></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.maxDrawdown')}</span><span className="kpi__num">{pct(-stats.maxDrawdownBp)}</span></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.fee')}</span><span className="kpi__num">{st.commissionBp / 100}%</span><span className="small">{t(locale, 'soc.feeShort')}</span></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.investors')}</span><span className="kpi__num">{st.investors}</span><span className="small">{t(locale, 'soc.dealsN', { n: stats.deals })}</span></div>
      </div>
      <Card title={t(locale, 'soc.curve')}>
        <p className="small">{t(locale, 'soc.curveHelp')}</p>
        <LineChart points={curve} currency={st.currency} title={t(locale, 'soc.curve')} tableLabel={t(locale, 'pf.table')} dayLabel={t(locale, 'pf.day')} valueLabel={t(locale, 'pf.value')} />
      </Card>
      <Card title={t(locale, 'soc.riskTitle')}>
        <p>{t(locale, 'soc.riskExplain', { n: stats.riskScore, dd: pct(-stats.maxDrawdownBp) })}</p>
        <p className="small">{t(locale, 'soc.riskWarning')}</p>
      </Card>
      {own ? (
        <Card title={t(locale, 'soc.yoursTitle')}>
          <div className="stack">
            <p>{t(locale, 'soc.ownNote')}</p>
            {st.status === 'active' ? <form action={closeStrategyAction}><input type="hidden" name="id" value={st.id} /><button className="h-btn h-btn--secondary h-btn--md" type="submit">{t(locale, 'soc.closeStrategy')}</button></form> : null}
          </div>
        </Card>
      ) : st.status !== 'active' ? <Banner tone="info" title={t(locale, 'soc.closedNote')} />
        : paused ? <Banner tone="pending" title={t(locale, 'err.money.paused')} />
        : (
          <Card title={t(locale, 'soc.copyTitle')}>
            <CopyForm strategyId={st.id} currency={st.currency} min={formatMinor(st.minInvestmentMinor, st.currency)} feePct={st.commissionBp / 100} requestKey={randomUUID().replace(/-/g, '')} />
          </Card>
        )}
      <p className="small">{t(locale, 'soc.minInvestment')}: <Money minor={st.minInvestmentMinor} currency={st.currency} /> · {t(locale, 'soc.strategyEquity')}: <Money minor={st.equityMinor} currency={st.currency} /></p>
    </div>
  );
}

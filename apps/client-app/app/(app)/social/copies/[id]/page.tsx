import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card, Money, StatusPill, StateView, formatDateTime } from '@helogen/ui';
import { lots } from '@helogen/insight';
import { requireUser, currentLocale } from '@/lib/session';
import { social } from '@/lib/social';
import { StopForm } from '../../forms';
import { stopCopyAction } from '../../actions';

export const metadata: Metadata = { title: 'My copy' };

export default async function CopyPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const s = await social();
  if (!s) notFound();
  const { id } = await params;
  // Only the investor's own copy: anyone else's id (or a made-up one) is "not found".
  const d = await s.investment({ userId: user.id, emailVerified: user.emailVerifiedAt !== null }, id);
  if (!d) notFound();
  const i = d.investment;
  const active = i.status === 'active';
  return (
    <div className="page">
      <a className="link small" href="/social?tab=copies">← {t(locale, 'soc.tab.copies')}</a>
      <header className="page__head">
        <h1>{i.strategyName}</h1>
        <p className="row">
          <StatusPill tone={active ? 'success' : 'neutral'}>{t(locale, active ? 'soc.active' : `soc.closed.${i.closeReason ?? 'investor'}` as never)}</StatusPill>
          <span className="small">{t(locale, 'soc.since', { date: formatDateTime(i.startedAt, { locale }) })}</span>
        </p>
      </header>
      <div className="kpi-grid">
        <div className="kpi"><span className="kpi__label">{t(locale, active ? 'soc.equity' : 'soc.returned')}</span><Money minor={active ? i.equityMinor : i.returnedMinor ?? 0n} currency={i.currency} size="lg" /></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.invested')}</span><Money minor={i.investedMinor} currency={i.currency} size="lg" /></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.result')}</span><Money minor={(active ? i.equityMinor : i.returnedMinor ?? 0n) - i.investedMinor} currency={i.currency} pnl size="lg" /></div>
        <div className="kpi"><span className="kpi__label">{t(locale, 'soc.feesPaid')}</span><Money minor={i.feesMinor} currency={i.currency} size="lg" /><span className="small">{t(locale, 'soc.feeRate', { pct: i.commissionBp / 100 })}</span></div>
      </div>
      <Card>
        <dl className="view-levels">
          <dt>{t(locale, 'soc.hwm')}</dt><dd><Money minor={i.hwmMinor} currency={i.currency} /> <span className="small">— {t(locale, 'soc.hwmHelp')}</span></dd>
          <dt>{t(locale, 'soc.stopLossShort')}</dt><dd>{i.stopLossMinor !== null ? <Money minor={i.stopLossMinor} currency={i.currency} /> : t(locale, 'soc.none')}</dd>
          {i.closedAt ? <><dt>{t(locale, 'soc.closedAt')}</dt><dd>{formatDateTime(i.closedAt, { locale })}</dd></> : null}
        </dl>
      </Card>
      {active ? <Card><div className="stack"><p className="small">{t(locale, 'soc.stopHelp')}</p><StopForm id={i.id} action={stopCopyAction} /></div></Card> : null}
      <Card title={t(locale, 'soc.settlements')}>
        {!d.settlements.length ? <p className="small">{t(locale, 'soc.noSettlements')}</p> : (
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'soc.settlements')}</caption>
              <thead><tr><th>{t(locale, 'soc.period')}</th><th className="num">{t(locale, 'soc.valueThen')}</th><th className="num">{t(locale, 'soc.hwm')}</th><th className="num">{t(locale, 'soc.fee')}</th></tr></thead>
              <tbody>{d.settlements.map((x) => (
                <tr key={x.periodKey}><td>{x.periodKey === 'close' ? t(locale, 'soc.atClose') : x.periodKey}</td><td className="num"><Money minor={x.equityMinor} currency={i.currency} /></td><td className="num"><Money minor={x.hwmBefore} currency={i.currency} /> → <Money minor={x.hwmAfter} currency={i.currency} /></td><td className="num"><Money minor={x.feeMinor} currency={i.currency} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title={t(locale, 'soc.copiedDeals')}>
        {!d.deals.length ? <StateView state="empty" title={t(locale, 'soc.noDeals')} message={t(locale, 'soc.noDealsText')} /> : (
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'soc.copiedDeals')}</caption>
              <thead><tr><th>{t(locale, 'pf.o.closed')}</th><th>{t(locale, 'pf.o.symbol')}</th><th>{t(locale, 'pf.o.side')}</th><th className="num">{t(locale, 'soc.providerLots')}</th><th className="num">{t(locale, 'soc.yourLots')}</th><th className="num">{t(locale, 'pf.o.net')}</th></tr></thead>
              <tbody>{d.deals.map((x) => (
                <tr key={x.id}><td>{formatDateTime(x.closedAt, { locale })}</td><td>{x.symbol}</td><td>{t(locale, x.side === 'buy' ? 'pf.o.buy' : 'pf.o.sell')}</td><td className="num">{lots(x.sourceVolume)}</td><td className="num">{x.volume ? lots(x.volume) : t(locale, 'soc.tooSmall')}</td><td className="num"><Money minor={x.pnlMinor} currency={i.currency} pnl /></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

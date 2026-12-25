import type { Metadata } from 'next';
import { t, Card, Banner, Money, StateView, formatDateTime } from '@helogen/ui';
import { PERIODS, GROUP_BY, curve, groupDays, groupEquity, lots, winRateBp, netOf, price, type PerfQuery } from '@helogen/insight';
import { currentLocale } from '@/lib/session';
import { requireActorSession } from '@/lib/accounts';
import { performance } from '@/lib/insight';
import { trading, tradeAccount } from '@/lib/trading';
import { PerfCharts, type PerfSeries } from './charts';

export const metadata: Metadata = { title: 'Performance' };
type Search = Record<string, string | string[] | undefined>;

/** Only plain strings from the address bar; arrays and odd shapes are dropped (the service checks the values). */
function query(sp: Search): PerfQuery {
  const s = (k: string) => (typeof sp[k] === 'string' && (sp[k] as string).length <= 200 ? (sp[k] as string) : undefined);
  return { account: s('account'), currency: s('currency'), period: s('period'), symbol: s('symbol'), cursor: s('cursor'), by: s('by') };
}
const qs = (o: Record<string, string | null | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { user, actor } = await requireActorSession();
  const locale = await currentLocale();
  const svc = await performance();
  const head = <header className="page__head"><h1>{t(locale, 'pf.title')}</h1><p>{t(locale, 'pf.lead')}</p></header>;
  if (!svc) return <div className="page pf-page">{head}<Banner tone="error" title={t(locale, 'money.needDb')} /></div>;
  const q = query(await searchParams);
  const o = await svc.overview(user.id, q);
  if (!o.ok) {
    return (
      <div className="page pf-page">{head}
        {o.reason === 'no_accounts'
          ? <StateView state="empty" title={t(locale, 'pf.noAccounts')} action={<a className="h-btn h-btn--primary h-btn--md" href="/accounts/new">{t(locale, 'tr.open')}</a>} />
          : <StateView state="error" title={t(locale, 'pf.notFound')} action={<a className="h-btn h-btn--secondary h-btn--md" href="/performance">{t(locale, 'pf.title')}</a>} />}
      </div>
    );
  }
  const orders = await svc.orders(user.id, { ...q, symbol: o.filter.symbol ?? undefined });
  const f = o.filter;
  const s = o.summary;
  const cur = f.currency;
  const accLabel = (id: string) => { const a = o.accounts.find((x) => x.id === id); return a ? `${t(locale, a.kind === 'demo' ? 'acc.tab.demo' : 'acc.tab.real')} #${a.number}${a.nickname ? ` · ${a.nickname}` : ''}` : '—'; };
  const base = { account: f.account, currency: f.account ? null : cur, period: f.period, symbol: f.symbol, by: f.by };
  const rate = winRateBp(s);
  // Charts grouped by the chosen day, week, month or year; result over time is the running total of those groups.
  const groups = groupDays(o.days, f.by);
  const series: PerfSeries = {
    net: groups.map((d) => ({ day: d.day, minor: d.netMinor.toString() })),
    orders: groups.map((d) => ({ day: d.day, minor: String(d.deals) })),
    volume: groups.map((d) => ({ day: d.day, minor: (d.volumeCentilots ?? 0n).toString() })),
    curve: curve(groups).map((d) => ({ day: d.day, minor: d.valueMinor.toString() })),
    equity: [],
  };
  // Equity now: balance plus open trades at current prices, for the accounts in this view (each checked as the owner's).
  // Reading it also saves today's value (TradingService.summary), so the Equity chart grows by itself while you trade.
  const eq = await equityNow(actor, o.scopeIds);
  {
    const today = new Date().toISOString().slice(0, 10);
    const days = o.equity.filter((d) => d.day !== today);
    if (eq && eq.priced && today >= o.from.toISOString().slice(0, 10)) days.push({ day: today, equityMinor: eq.equity, balanceMinor: eq.balance });
    series.equity = groupEquity(days, f.by).map((d) => ({ day: d.day, minor: d.equityMinor.toString() }));
  }
  const periodLink = (p: string) => `/performance?${qs({ ...base, period: p, by: null })}`;
  const filterIcon = <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" /></svg>;
  return (
    <div className="page pf-page">
      {head}
      <div className="pf-bar">
        <nav className="pf-quick" aria-label={t(locale, 'pf.period')}>
          {(['1d', '7d', '30d', '365d'] as const).map((p) => (
            <a key={p} className="pf-quick__chip" href={periodLink(p)} aria-current={f.period === p ? 'page' : undefined}>{t(locale, `pf.q.${p}`)}</a>
          ))}
        </nav>
        <details className="pf-filter">
          <summary className="h-btn h-btn--secondary h-btn--md">{filterIcon}<span>{t(locale, 'pf.filter')}</span></summary>
          <form className="pf-filter__panel" method="get">
            <label className="h-field"><span className="h-field__label">{t(locale, 'pf.account')}</span>
              <select className="h-input" name="account" defaultValue={f.account ?? ''}>
                <option value="">{t(locale, 'pf.allAccounts')}</option>
                {o.accounts.map((a) => <option key={a.id} value={a.id}>{accLabel(a.id)} · {a.currency}</option>)}
              </select></label>
            {o.currencies.length > 1 ? (
              <label className="h-field"><span className="h-field__label">{t(locale, 'pf.currency')}</span>
                <select className="h-input" name="currency" defaultValue={cur}>{o.currencies.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
            ) : null}
            <label className="h-field"><span className="h-field__label">{t(locale, 'pf.period')}</span>
              <select className="h-input" name="period" defaultValue={f.period}>{Object.keys(PERIODS).map((p) => <option key={p} value={p}>{t(locale, `pf.p.${p as keyof typeof PERIODS}`)}</option>)}</select></label>
            <label className="h-field"><span className="h-field__label">{t(locale, 'pf.by')}</span>
              <select className="h-input" name="by" defaultValue={f.by}>{GROUP_BY.map((b) => <option key={b} value={b}>{t(locale, `pf.by.${b}`)}</option>)}</select></label>
            <label className="h-field"><span className="h-field__label">{t(locale, 'pf.symbol')}</span>
              <select className="h-input" name="symbol" defaultValue={f.symbol ?? ''}>
                <option value="">{t(locale, 'pf.allSymbols')}</option>
                {o.symbols.map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            <div className="row">
              <button className="h-btn h-btn--primary h-btn--md" type="submit">{t(locale, 'pf.show')}</button>
              <a className="h-btn h-btn--ghost h-btn--md" href={`/api/performance-csv?${qs(base)}`} download>{t(locale, 'pf.csv')}</a>
            </div>
          </form>
        </details>
      </div>

      <section className="pf-sum" aria-labelledby="pf-sum">
        <h2 id="pf-sum" className="pf-h2">{t(locale, 'pf.summary')}</h2>
        <div className="pf-sum__grid">
          <div className="pf-stat">
            <span className="pf-stat__label">{t(locale, 'pf.net')}</span>
            <span className="pf-stat__big"><Money minor={s.netMinor} currency={cur} pnl size="lg" /></span>
            <dl className="pf-stat__more">
              <dt>{t(locale, 'pf.profit')}</dt><dd className="pf-pos"><Money minor={s.grossProfitMinor} currency={cur} /></dd>
              <dt>{t(locale, 'pf.loss')}</dt><dd className="pf-neg"><Money minor={s.grossLossMinor} currency={cur} /></dd>
              <dt>{t(locale, 'pf.costs')}</dt><dd><Money minor={s.commissionMinor + s.swapMinor} currency={cur} /></dd>
              <dt>{t(locale, 'pf.unrealised')}</dt><dd>{eq ? <Money minor={eq.equity - eq.balance} currency={cur} pnl /> : '—'}</dd>
            </dl>
          </div>
          <div className="pf-stat">
            <span className="pf-stat__label">{t(locale, 'pf.deals')}</span>
            <span className="pf-stat__big kpi__num">{s.deals}</span>
            <dl className="pf-stat__more">
              <dt>{t(locale, 'pf.profitable')}</dt><dd>{s.wins}</dd>
              <dt>{t(locale, 'pf.unprofitable')}</dt><dd>{s.losses}</dd>
              <dt>{t(locale, 'pf.winRate')}</dt><dd>{(rate / 100).toFixed(rate % 100 ? 2 : 0)}%</dd>
            </dl>
          </div>
          <div className="pf-stat">
            <span className="pf-stat__label">{t(locale, 'pf.volume')}</span>
            <span className="pf-stat__big kpi__num">{t(locale, 'pf.lots', { n: lots(s.volumeCentilots) })}</span>
            <dl className="pf-stat__more">
              <dt>{t(locale, 'pf.lifetime')}</dt><dd>{t(locale, 'pf.lots', { n: lots(o.lifetimeVolumeCentilots) })}</dd>
              {s.bestMinor !== null ? <><dt>{t(locale, 'pf.best')}</dt><dd><Money minor={s.bestMinor} currency={cur} pnl /></dd></> : null}
              {s.worstMinor !== null ? <><dt>{t(locale, 'pf.worst')}</dt><dd><Money minor={s.worstMinor} currency={cur} pnl /></dd></> : null}
            </dl>
          </div>
          <div className="pf-stat">
            <span className="pf-stat__label">{t(locale, 'pf.equity')}</span>
            <span className="pf-stat__big">{eq ? <Money minor={eq.equity} currency={cur} size="lg" /> : '—'}</span>
            <dl className="pf-stat__more">
              <dt>{t(locale, 'pf.current')}</dt><dd>{eq ? <Money minor={eq.equity} currency={cur} /> : '—'}</dd>
              <dt>{t(locale, 'pf.balance')}</dt><dd>{eq ? <Money minor={eq.balance} currency={cur} /> : '—'}</dd>
            </dl>
            {eq && !eq.priced ? <span className="small">{t(locale, 'pf.equityStale')}</span> : null}
          </div>
        </div>
      </section>

      <section className="pf-sum" aria-labelledby="pf-charts">
        <h2 id="pf-charts" className="pf-h2">{t(locale, 'pf.charts')}</h2>
        {!s.deals ? <StateView state="empty" title={t(locale, 'pf.empty')} message={t(locale, 'pf.emptyText')} /> : (
          <Card><PerfCharts series={series} currency={cur} /></Card>
        )}
      </section>

      <Card title={t(locale, 'pf.benefits')}>
        <dl className="view-levels">
          <dt>{t(locale, 'pf.b.nbp')}</dt><dd>{t(locale, 'pf.b.on')} <span className="small">— {t(locale, 'pf.b.nbpText')}</span></dd>
          <dt>{t(locale, 'pf.b.swap')}</dt><dd>{s.deals ? <Money minor={s.swapSavedMinor} currency={cur} /> : '—'}</dd>
          <dt>{t(locale, 'pf.b.noComm')}</dt><dd>{s.deals ? t(locale, 'pf.winOf', { wins: s.noCommissionDeals, deals: s.deals }) : '—'}</dd>
        </dl>
      </Card>

      {orders.ok && orders.deals.length ? (
        <Card title={t(locale, 'pf.orders')}>
          <div className="h-table-wrap h-table-wrap--box" tabIndex={0} role="region" aria-label={t(locale, 'pf.orders')}>
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'pf.orders')}</caption>
              <thead><tr><th>{t(locale, 'pf.o.closed')}</th><th>{t(locale, 'pf.o.account')}</th><th>{t(locale, 'pf.o.symbol')}</th><th>{t(locale, 'pf.o.side')}</th><th className="num">{t(locale, 'pf.o.lots')}</th><th className="num">{t(locale, 'pf.o.open')}</th><th className="num">{t(locale, 'pf.o.close')}</th><th className="num">{t(locale, 'pf.o.net')}</th></tr></thead>
              <tbody>
                {orders.deals.map((d) => (
                  <tr key={d.id}>
                    <td className="nowrap">{formatDateTime(d.closedAt, { locale })}</td>
                    <td className="small nowrap">{accLabel(d.accountId)}</td>
                    <td>{d.symbol}</td>
                    <td>{t(locale, d.side === 'buy' ? 'pf.o.buy' : 'pf.o.sell')}</td>
                    <td className="num">{lots(d.volumeCentilots)}</td>
                    <td className="num">{price(d.openPricePoints, d.digits)}</td>
                    <td className="num">{price(d.closePricePoints, d.digits)}</td>
                    <td className="num"><Money minor={netOf(d)} currency={d.currency} pnl /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row pf-more">
            {q.cursor ? <a className="h-btn h-btn--ghost h-btn--md" href={`/performance?${qs(base)}`}>{t(locale, 'pf.first')}</a> : null}
            {orders.next ? <a className="h-btn h-btn--secondary h-btn--md" href={`/performance?${qs({ ...base, cursor: orders.next })}`}>{t(locale, 'pf.more')}</a> : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/** Balance and equity now (open trades at current prices) of these accounts, added up; null when it cannot be read. */
async function equityNow(actor: Awaited<ReturnType<typeof requireActorSession>>['actor'], ids: readonly string[]): Promise<{ balance: bigint; equity: bigint; priced: boolean } | null> {
  try {
    const svc = await trading();
    if (!svc || !ids.length) return null;
    let balance = 0n, equity = 0n, priced = true, any = false;
    for (const id of ids.slice(0, 50)) {
      const a = await tradeAccount(actor, id);
      if (!a || a.status !== 'active') continue;
      const r = await svc.summary(actor.user.id, a);
      if (!r.ok) continue;
      any = true;
      balance += BigInt(r.summary.balanceMinor); equity += BigInt(r.summary.equityMinor); priced &&= r.summary.priced;
    }
    return any ? { balance, equity, priced } : null;
  } catch { return null; }
}

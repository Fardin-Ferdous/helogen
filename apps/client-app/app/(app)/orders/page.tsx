import type { Metadata } from 'next';
import { t, Banner, Money, StateView, formatDateTime } from '@helogen/ui';
import { lots, netOf, price, parseRange, type Deal, type OpenPosition, type PerfAccount } from '@helogen/insight';
import { findType } from '@helogen/accounts';
import { requireUser, currentLocale, currentTerminal } from '@/lib/session';
import { MarketLink } from '../market-link';
import { performance } from '@/lib/insight';
import { OrdersBar } from './orders-bar';
import './orders.css';

export const metadata: Metadata = { title: 'Order history' };

// Order history like the owner's screenshots (2026-12-13): one account at a time, Closed orders / Open orders, a date
// range ("All time" by default) and Download CSV. Everything comes from the address bar and is checked on the server:
// the performance service only reads the signed-in customer's own accounts (another id → nothing), dates go through
// parseRange (junk → all time), the cursor is checked by decodeCursor.
type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' && v.length <= 200 ? v : undefined);

export default async function OrdersPage({ searchParams }: { searchParams: Search }) {
  const { user } = await requireUser();
  const [locale, choice] = await Promise.all([currentLocale(), currentTerminal()]);
  const sp = await searchParams;
  const svc = await performance();
  const head = <header className="page__head"><h1>{t(locale, 'ord.title')}</h1></header>;
  if (!svc) return <div className="page">{head}<Banner tone="error" title={t(locale, 'money.needDb')} /></div>;

  const base = await svc.overview(user.id, { period: '1d' });
  if (!base.ok) {
    return (
      <div className="page oh">{head}
        <StateView state="empty" title={t(locale, 'ord.noAccounts')} message={t(locale, 'ord.noAccountsText')}
          action={<a className="h-btn h-btn--primary h-btn--md" href="/accounts/new">{t(locale, 'ord.create')}</a>} />
      </div>
    );
  }
  const accounts: PerfAccount[] = base.accounts;
  const asked = one(sp.account);
  const account = accounts.find((a) => a.id === asked) ?? accounts.find((a) => a.status === 'active') ?? accounts[0]!;
  const view: 'closed' | 'open' = one(sp.view) === 'open' ? 'open' : 'closed';
  const range = parseRange(one(sp.from), one(sp.to), Date.now());
  const q = range ? { account: account.id, from: one(sp.from), to: one(sp.to) } : { account: account.id, period: 'all' };

  let deals: Deal[] = [];
  let positions: OpenPosition[] = [];
  let next: string | null = null;
  if (view === 'closed') {
    const r = await svc.orders(user.id, { ...q, cursor: one(sp.cursor) });
    if (r.ok) { deals = r.deals; next = r.next; }
  } else {
    const r = await svc.open(user.id, q);
    if (r.ok) positions = r.positions;
  }

  const typeName = (a: PerfAccount) => findType(a.typeId)?.name ?? a.typeId.charAt(0).toUpperCase() + a.typeId.slice(1);
  const options = accounts.map((a) => ({ id: a.id, name: `${typeName(a)}${a.kind === 'demo' ? ` (${t(locale, 'acc.tab.demo')})` : ''}`, number: a.number }));
  const keep = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ account: account.id, view, ...(range ? { from: one(sp.from)!, to: one(sp.to)! } : {}), ...extra });
    return `/orders?${p.toString()}`;
  };
  const csv = view === 'closed' && deals.length
    ? `/api/performance-csv?${new URLSearchParams({ account: account.id, ...(range ? { from: one(sp.from)!, to: one(sp.to)! } : { period: 'all' }) }).toString()}`
    : null;

  const empty = (
    <div className="oh-empty" role="status">
      <svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" /><path d="M3.5 13.5h4.2l1.6 2.5h5.4l1.6-2.5h4.2" />
      </svg>
      <p>{t(locale, view === 'closed' ? 'oh.emptyClosed' : 'oh.emptyOpen')}</p>
    </div>
  );

  return (
    <div className="page oh">
      {head}
      <OrdersBar accounts={options} account={account.id} view={view} from={range ? one(sp.from)! : null} to={range ? one(sp.to)! : null}
        csv={csv} today={new Date().toISOString().slice(0, 10)} />
      {view === 'closed' ? (
        deals.length ? (
          <div className="h-table-wrap h-table-wrap--box oh-table" tabIndex={0} role="region" aria-label={t(locale, 'oh.closed')}>
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'oh.closed')}</caption>
              <thead><tr><th>{t(locale, 'pf.o.closed')}</th><th>{t(locale, 'oh.ticket')}</th><th>{t(locale, 'pf.o.symbol')}</th><th>{t(locale, 'pf.o.side')}</th><th className="num">{t(locale, 'pf.o.lots')}</th><th className="num">{t(locale, 'pf.o.open')}</th><th className="num">{t(locale, 'pf.o.close')}</th><th className="num">{t(locale, 'pf.o.net')}</th></tr></thead>
              <tbody>
                {deals.map((d) => (
                  <tr key={d.id}>
                    <td className="nowrap">{formatDateTime(d.closedAt, { locale })}</td>
                    <td className="num small">{d.ticket}</td>
                    <td><MarketLink symbol={d.symbol} choice={choice} title={t(locale, 'mkt.tradeOn', { symbol: d.symbol })} /></td>
                    <td className={d.side === 'buy' ? 'oh-buy' : 'oh-sell'}>{t(locale, d.side === 'buy' ? 'pf.o.buy' : 'pf.o.sell')}</td>
                    <td className="num">{lots(d.volumeCentilots)}</td>
                    <td className="num">{price(d.openPricePoints, d.digits)}</td>
                    <td className="num">{price(d.closePricePoints, d.digits)}</td>
                    <td className="num"><Money minor={netOf(d)} currency={d.currency} pnl /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : empty
      ) : positions.length ? (
        <div className="h-table-wrap h-table-wrap--box oh-table" tabIndex={0} role="region" aria-label={t(locale, 'oh.open')}>
          <table className="h-table">
            <caption className="sr-only">{t(locale, 'oh.open')}</caption>
            <thead><tr><th>{t(locale, 'oh.opened')}</th><th>{t(locale, 'oh.ticket')}</th><th>{t(locale, 'pf.o.symbol')}</th><th>{t(locale, 'pf.o.side')}</th><th className="num">{t(locale, 'pf.o.lots')}</th><th className="num">{t(locale, 'pf.o.open')}</th><th className="num">{t(locale, 'oh.sl')}</th><th className="num">{t(locale, 'oh.tp')}</th></tr></thead>
            <tbody>
              {positions.map((p) => (
                <tr key={p.id}>
                  <td className="nowrap">{formatDateTime(p.openedAt, { locale })}</td>
                  <td className="num small">{p.ticket}</td>
                  <td><MarketLink symbol={p.symbol} choice={choice} title={t(locale, 'mkt.tradeOn', { symbol: p.symbol })} /></td>
                  <td className={p.side === 'buy' ? 'oh-buy' : 'oh-sell'}>{t(locale, p.side === 'buy' ? 'pf.o.buy' : 'pf.o.sell')}</td>
                  <td className="num">{lots(p.volumeCentilots)}</td>
                  <td className="num">{price(p.openPricePoints, p.digits)}</td>
                  <td className="num">{p.stopLossPoints === null ? '—' : price(p.stopLossPoints, p.digits)}</td>
                  <td className="num">{p.takeProfitPoints === null ? '—' : price(p.takeProfitPoints, p.digits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : empty}
      {next ? <div className="row oh-more"><a className="h-btn h-btn--secondary h-btn--md" href={keep({ cursor: next })}>{t(locale, 'oh.older')}</a></div> : null}
    </div>
  );
}

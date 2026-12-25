import type { Metadata } from 'next';
import { t, Banner, Money, StatusPill, formatDateTime } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { cancelWithdrawalAction } from '../money-actions';
import { readSearch, toFilter, groupOf, type Search } from '@/lib/history-filter';
import { supportServices } from '@/lib/support';
import { HistoryBar } from './history-bar';
import './history.css';

export const metadata: Metadata = { title: 'Transaction history' };
const tone = (st: string) => (groupOf(st) === 'done' ? 'success' : groupOf(st) === 'rejected' ? 'error' : 'pending');
// Transaction history like the owner's screenshots (2026-12-13): filter pills, support links, a plain empty state.

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { user, actor, moneyActor } = await requireMoneyActor();
  const [locale, m, sp, sup] = await Promise.all([currentLocale(), money(), searchParams, supportServices()]);
  const accs = m ? await moneyAccounts(moneyActor, actor) : null;
  if (!m || !accs) return <div className="page"><Banner tone="error" title={t(locale, 'money.needDb')} /></div>;
  const now = Date.now();
  const f = readSearch(sp, now);
  // An account id must be one of the customer's own; anything else shows all accounts.
  if (f.account && !accs.some((a) => a.id === f.account)) f.account = null;
  const rows = await m.money.history(moneyActor, toFilter(f, now));
  const open = sup ? (await sup.support.myTickets({ userId: user.id }).catch(() => [])).filter((x) => x.status !== 'closed').length : 0;
  const names = new Map(accs.map((a) => [a.id, a.kind === 'wallet' ? t(locale, 'money.wallet') : `${a.label}${a.number ? ` #${a.number}` : ''}`]));
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => typeof v === 'string' && v && v.length <= 80) as [string, string][]).toString();
  const status = (type: string, st: string) => t(locale, (type === 'copy' ? `soc.h.${st}` : type === 'reward' ? `ref.h.${st}` : `${type === 'deposit' ? 'dep' : type === 'withdrawal' ? 'wd' : 'tr'}.status.${st}`) as never);
  return (
    <div className="page th">
      <header className="th-head">
        <h1>{t(locale, 'hist.title')}</h1>
        <nav className="th-links" aria-label={t(locale, 'th.help')}>
          <a href="/support/new">{t(locale, 'th.getSupport')}</a>
          <span aria-hidden="true">|</span>
          <a href="/support">{t(locale, 'th.requests')}</a><span className="th-count" aria-label={t(locale, 'th.openCount', { n: String(open) })}>{open}</span>
        </nav>
      </header>
      <div className="th-tools">
        <HistoryBar f={f} accounts={accs.map((a) => ({ id: a.id, name: names.get(a.id) ?? '—' }))} today={new Date(now).toISOString().slice(0, 10)} />
        {rows.length ? <a className="th-csv" href={`/api/history-csv${qs ? `?${qs}` : ''}`} download>{t(locale, 'hist.csv')}</a> : null}
      </div>
      {!rows.length ? (
        <div className="th-empty" role="status">
          <svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21M8.6 8.8a2 2 0 1 1 2.6 1.9c-.5.2-.7.6-.7 1.1M10.5 13.6v.1" />
          </svg>
          <h2>{t(locale, 'th.emptyTitle')}</h2>
          <p>{t(locale, 'th.emptyText')}</p>
          <a className="h-btn h-btn--primary h-btn--md" href="/history">{t(locale, 'th.reset')}</a>
        </div>
      ) : (
        <div className="th-list">
          <div className="h-table-wrap h-table-wrap--box" tabIndex={0} role="region" aria-label={t(locale, 'hist.title')}>
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'hist.title')}</caption>
              <thead><tr><th>{t(locale, 'hist.date')}</th><th>{t(locale, 'hist.type')}</th><th>{t(locale, 'money.account')}</th><th className="num">{t(locale, 'money.amount')}</th><th>{t(locale, 'hist.status')}</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.type}-${r.id}`}>
                    <td>{formatDateTime(r.createdAt, { locale })}</td>
                    <td>{t(locale, `hist.t.${r.type}`)}{r.route ? <><br /><span className="small">{r.route}</span></> : null}</td>
                    <td>{names.get(r.accountId) ?? '—'}{r.toAccountId ? <> → {names.get(r.toAccountId) ?? '—'}</> : null}</td>
                    <td className="num"><Money minor={r.type === 'withdrawal' ? -r.amountMinor : r.amountMinor} currency={r.currency} /></td>
                    <td><StatusPill tone={tone(r.status)}>{t(locale, `th.s.${groupOf(r.status)}`)}</StatusPill><br /><span className="small">{status(r.type, r.status)}</span></td>
                    <td>{r.type === 'withdrawal' && r.status === 'requested' ? (
                      <form action={cancelWithdrawalAction}><input type="hidden" name="id" value={r.id} /><button className="h-btn h-btn--ghost h-btn--md" type="submit">{t(locale, 'wd.cancel')}</button></form>
                    ) : r.type === 'deposit' ? <a className="link small" href={`/deposit/${r.id}`}>›</a>
                      : r.type === 'copy' && r.status !== 'copy_fee' ? <a className="link small" href={`/social/copies/${r.id}`}>›</a> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

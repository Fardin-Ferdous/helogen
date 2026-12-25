import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Banner, CoinIcon, formatMoney } from '@helogen/ui';
import type { AccountView } from '@helogen/accounts';
import type { HistoryRow } from '@helogen/money';
import { currentLocale } from '@/lib/session';
import { lookFlags, realOnly } from '@/lib/look';
import { accounts } from '@/lib/accounts';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { groupOf } from '@/lib/history-filter';
import { Portfolio, AccountsRail, type PortfolioItem } from './parts';
import './dashboard.css';

export const metadata: Metadata = { title: 'Dashboard' };

// The trader dashboard home (owner, 2026-12-14, from his screenshot): Portfolio, Last transactions and Trading
// accounts on one calm page. It only shows what the money and accounts services already return for the signed-in
// customer (the session is checked again here); every button goes to the page that does the work and checks again.

type Locale = 'en' | 'bn';
const PLATFORM: Record<string, string> = { helogen: 'Helogen', mt5: 'MT5' };
const DAY = 86_400_000;

const short = (d: Date, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dhaka' }).format(d);

const KindMark = ({ type }: { type: HistoryRow['type'] }) => (
  <span className="dash-tx__kind" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      {type === 'deposit' || type === 'reward' ? <path d="M12 5v14M6 13l6 6 6-6" /> : type === 'withdrawal' ? <path d="M12 19V5M6 11l6-6 6 6" /> : <path d="M4 8h15l-4-4M20 16H5l4 4" />}
    </svg>
  </span>
);

function TxRow({ r, locale }: { r: HistoryRow; locale: Locale }) {
  const g = groupOf(r.status);
  const out = r.type === 'withdrawal';
  const amount = formatMoney(r.amountMinor, r.currency, { locale, symbol: false });
  return (
    <li className="dash-tx">
      <span className="dash-tx__icon"><CoinIcon coin={r.currency} size={34} /><KindMark type={r.type} /></span>
      <span className="dash-tx__what">
        <span>{t(locale, `hist.t.${r.type}`)}</span>
        <span className="dash-sub">{short(r.createdAt, locale)}</span>
      </span>
      <span className="dash-tx__amt">
        <span className={`num dash-tx__sum${out || g !== 'done' ? '' : ' dash-tx__sum--in'}`}>{out ? '− ' : ''}{amount} {r.currency}</span>
        <span className={`dash-status dash-status--${g}`}>{t(locale, `th.s.${g}`)}</span>
      </span>
    </li>
  );
}

function AccountCard({ a, locale }: { a: AccountView; locale: Locale }) {
  const id = encodeURIComponent(a.id);
  return (
    <article className="dash-card dash-acc" aria-labelledby={`dash-acc-${a.id}`}>
      <div className="dash-acc__top">
        <CoinIcon coin={a.currency} size={34} />
        <span className="dash-badges">
          <span className="dash-badge">{t(locale, a.kind === 'demo' ? 'acc.badge.demo' : 'acc.badge.real')}</span>
          <span className="dash-badge dash-badge--strong">{PLATFORM[a.platform] ?? a.platform.toUpperCase()}</span>
        </span>
      </div>
      <p className="dash-acc__bal" id={`dash-acc-${a.id}`}>
        <span className="num">{formatMoney(a.balanceMinor, a.currency, { locale, symbol: false })}</span> <span className="dash-acc__cur">{a.currency}</span>
      </p>
      <a className="dash-sub dash-acc__num" href={`/accounts/${id}`}># {a.number}{a.nickname ? ` · ${a.nickname}` : ''}</a>
      {a.kind === 'real'
        ? <a className="dash-act dash-act--full" href={`/deposit?account=${id}`}>{t(locale, 'dash.deposit')}</a>
        : <a className="dash-act dash-act--full" href={`/accounts/${id}#demo-balance`}>{t(locale, 'dash.topUpDemo')}</a>}
    </article>
  );
}

export default async function DashboardPage() {
  const look = lookFlags();
  if (!look.isOn('dashboard.home')) notFound();
  const { actor, moneyActor } = await requireMoneyActor();
  const showPf = look.isOn('dashboard.portfolio');
  const showTx = look.isOn('dashboard.last_tx');
  const showAcc = look.isOn('dashboard.account_cards');
  const [locale, m, list] = await Promise.all([
    currentLocale(),
    money(),
    showAcc ? accounts().then((s) => s.list(actor)) : Promise.resolve([] as AccountView[]),
  ]);
  const accs = m && (showPf || showTx) ? await moneyAccounts(moneyActor, actor) : null;
  const now = Date.now();
  // Newest money movements across all the customer's accounts (the service reads only this customer's rows).
  const rows = m && showTx ? await m.money.history(moneyActor, { from: new Date(now - 3650 * DAY), to: new Date(now + DAY), limit: 8 }) : [];
  const wallet = accs?.find((a) => a.kind === 'wallet');
  const currency = wallet?.currency ?? 'USD';
  const items: PortfolioItem[] = (accs ?? []).map((a) => ({
    id: a.id,
    kind: a.kind === 'wallet' ? 'wallet' : 'account',
    label: a.kind === 'wallet' ? t(locale, 'money.wallet') : `${a.label}${a.number ? ` #${a.number}` : ''}`,
    currency: a.currency,
    balanceMinor: a.balanceMinor.toString(),
  }));
  const only = realOnly();
  const cards = list.filter((a) => a.status === 'active' && (!only || a.kind === 'real'));
  const plus = <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
  const noDb = !m && (showPf || showTx);

  return (
    <div className="page dash">
      {noDb ? <Banner tone="error" title={t(locale, 'money.needDb')} /> : null}
      {(showPf || showTx) && !noDb ? (
        <div className={`dash-grid${showPf && showTx ? '' : ' dash-grid--one'}`}>
          {showPf ? (
            <section className="dash-sec" aria-labelledby="dash-pf">
              <div className="dash-sec__head"><h2 id="dash-pf">{t(locale, 'dash.portfolio')}</h2></div>
              {accs ? <Portfolio items={items} currency={currency} trade={look.isOn('accounts.trade')} /> : <Banner tone="error" title={t(locale, 'money.needDb')} />}
            </section>
          ) : null}
          {showTx ? (
            <section className="dash-sec" aria-labelledby="dash-tx">
              <div className="dash-sec__head">
                <h2 id="dash-tx">{t(locale, 'dash.lastTx')}</h2>
                <a className="dash-link dash-link--end" href="/history?period=3m">{t(locale, 'dash.all')} <span aria-hidden="true">›</span></a>
              </div>
              <div className="dash-card dash-txs">
                {rows.length ? <ul>{rows.map((r) => <TxRow key={`${r.type}-${r.id}`} r={r} locale={locale} />)}</ul>
                  : <p className="dash-empty" role="status">{t(locale, 'dash.txEmpty')}</p>}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
      {showAcc ? (
        <AccountsRail title={t(locale, 'dash.accounts')}
          create={<a className="dash-link" href="/accounts/new">{plus} {t(locale, 'dash.createNew')}</a>}>
          {cards.length ? cards.map((a) => <AccountCard key={a.id} a={a} locale={locale} />)
            : <p className="dash-card dash-empty" role="status">{t(locale, 'dash.accountsEmpty')}</p>}
        </AccountsRail>
      ) : null}
    </div>
  );
}

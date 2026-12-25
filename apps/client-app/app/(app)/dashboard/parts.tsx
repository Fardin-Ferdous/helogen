'use client';
// Dashboard pieces that need the browser (owner, 2026-12-14): the Portfolio chips (All / Trading accounts / Wallet)
// and the arrows of the trading-account row. Display only: every amount comes from the server, every button goes to
// a page that checks the session, the owner and the amount again.
import { useRef, useState, type ReactNode } from 'react';
import { CoinIcon, useUI, formatMoney } from '@helogen/ui';

export interface PortfolioItem { id: string; kind: 'wallet' | 'account'; label: string; currency: string; balanceMinor: string }
type Chip = 'all' | 'account' | 'wallet';

const Icon = {
  down: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>,
  up: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>,
  swap: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h15l-4-4M20 16H5l4 4" /></svg>,
  trade: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M7 4v16M17 4v16" /><rect x="4.5" y="8" width="5" height="7" rx="1" /><rect x="14.5" y="6" width="5" height="9" rx="1" /></svg>,
};

/** Share of a balance in the total, as text ("96.85 %"); only for balances in the total's currency (no rates, rule 14). */
function share(part: bigint, total: bigint): string {
  if (total <= 0n || part <= 0n) return '0 %';
  const bp = Number((part * 10000n) / total);
  return `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')} %`;
}

export function Portfolio({ items, currency, trade }: { items: PortfolioItem[]; currency: string; trade: boolean }) {
  const { t, locale } = useUI();
  const [chip, setChip] = useState<Chip>('all');
  const shown = items.filter((i) => chip === 'all' || i.kind === chip);
  const total = shown.filter((i) => i.currency === currency).reduce((n, i) => n + BigInt(i.balanceMinor), 0n);
  const chips: [Chip, string][] = [['all', t('dash.chip.all')], ['account', t('dash.chip.accounts')], ['wallet', t('dash.chip.wallet')]];
  return (
    <div className="dash-card dash-pf">
      <div className="dash-chips" role="group" aria-label={t('dash.portfolio')}>
        {chips.map(([id, label]) => (
          <button key={id} type="button" className="dash-chip" aria-pressed={chip === id} onClick={() => setChip(id)}>{label}</button>
        ))}
      </div>
      <div className="dash-pf__top">
        <div>
          <p className="dash-pf__label" title={t('dash.balanceNote', { currency })}>{t('dash.balance')}</p>
          <p className="dash-pf__total">
            <span className="num">{formatMoney(total, currency, { locale, symbol: false })}</span> <span className="dash-pf__cur">{currency}</span>
          </p>
        </div>
        <a className="h-btn h-btn--primary h-btn--md dash-pf__deposit" href="/deposit">{Icon.down} {t('dash.deposit')}</a>
      </div>
      <div className="dash-pf__actions">
        <a className="dash-act" href="/transfer">{Icon.swap} {t('dash.transfer')}</a>
        {trade ? <a className="dash-act" href="/terminal" target="_blank" rel="noopener noreferrer">{Icon.trade} {t('dash.trade')}</a> : null}
        <a className="dash-act" href="/withdraw">{Icon.up} {t('dash.withdraw')}</a>
      </div>
      {shown.length ? (
        <ul className="dash-assets">
          {shown.map((i) => {
            const v = BigInt(i.balanceMinor);
            return (
              <li key={i.id} className="dash-asset">
                <CoinIcon coin={i.currency} size={34} />
                <span className="dash-asset__name">
                  <span>{i.label}</span>
                  <span className="dash-sub">{i.currency === currency ? share(v, total) : t('dash.notInTotal')}</span>
                </span>
                <span className="dash-asset__amt">
                  <span className="num">{formatMoney(v, i.currency, { locale, symbol: false })}</span>
                  <span className="dash-sub">{i.currency}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="dash-empty" role="status">{t('dash.assetsEmpty')}</p>}
    </div>
  );
}

/** The trading-account cards in one row, with ‹ › to move along it (also scrolls by touch and keyboard). */
export function AccountsRail({ children, title, create }: { children: ReactNode; title: string; create: ReactNode }) {
  const { t } = useUI();
  const row = useRef<HTMLDivElement>(null);
  const move = (dir: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    const card = el.firstElementChild as HTMLElement | null;
    el.scrollBy({ left: dir * ((card?.offsetWidth ?? 300) + 16), behavior: 'smooth' });
  };
  return (
    <section className="dash-sec dash-sec--wide" aria-labelledby="dash-accounts">
      <div className="dash-sec__head">
        <h2 id="dash-accounts">{title}</h2>
        {create}
        <div className="dash-arrows">
          <button type="button" className="dash-arrow" aria-label={t('dash.prev')} onClick={() => move(-1)}>‹</button>
          <button type="button" className="dash-arrow" aria-label={t('dash.next')} onClick={() => move(1)}>›</button>
        </div>
      </div>
      <div className="dash-rail" ref={row} tabIndex={0} role="region" aria-label={title}>{children}</div>
    </section>
  );
}

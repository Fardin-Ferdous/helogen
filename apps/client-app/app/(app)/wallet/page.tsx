import type { Metadata } from 'next';
import { t, Card, Banner, Money } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, moneyAccounts, requireMoneyActor } from '@/lib/money';
import { controls } from '@/lib/controls';

export const metadata: Metadata = { title: 'Funding wallet' };

// The funding wallet: the customer's own wallet ledger account (read through the money service, owner-checked).
export default async function WalletPage() {
  const { actor, moneyActor } = await requireMoneyActor();
  const locale = await currentLocale();
  const accs = (await money()) ? await moneyAccounts(moneyActor, actor) : null;
  const wallet = accs?.find((a) => a.kind === 'wallet');
  const steps = ['fw.how1', 'fw.how2', 'fw.how3'] as const;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'fw.title')}</h1><p>{t(locale, 'fw.lead')}</p></header>
      {!wallet ? <Banner tone="error" title={t(locale, 'fw.unavailable')} /> : (
        <Card hero>
          <div className="fw">
            <div className="stack-tight">
              <span className="kpi__label">{t(locale, 'fw.balance')}</span>
              <Money minor={wallet.balanceMinor} currency={wallet.currency} size="xl" />
            </div>
            <div className="row">
              <a className="h-btn h-btn--primary h-btn--md" href="/deposit">{t(locale, 'fw.deposit')}</a>
              <a className="h-btn h-btn--secondary h-btn--md" href="/withdraw">{t(locale, 'fw.withdraw')}</a>
              <a className="h-btn h-btn--secondary h-btn--md" href="/transfer">{t(locale, 'fw.transfer')}</a>
              {controls().flags.isOn('wallet.metamask') ? <a className="h-btn h-btn--secondary h-btn--md" href="/metamask">{t(locale, 'wallet.mm.open')}</a> : null}
            </div>
          </div>
        </Card>
      )}
      <Card title={t(locale, 'fw.how')}>
        <ol className="steps">
          {steps.map((k, i) => (
            <li key={k} className="steps__item"><span className="steps__num" aria-hidden="true">{i + 1}</span><span className="steps__body">{t(locale, k)}</span></li>
          ))}
        </ol>
        <p><a className="link" href="/history">{t(locale, 'fw.history')} →</a></p>
      </Card>
    </div>
  );
}

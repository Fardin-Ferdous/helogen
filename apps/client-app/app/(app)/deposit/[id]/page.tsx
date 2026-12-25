import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card, Money, StatusPill, formatDateTime } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, requireMoneyActor } from '@/lib/money';
import { cancelDepositAction } from '../../money-actions';

export const metadata: Metadata = { title: 'Deposit status' };
const tone = { created: 'neutral', pending: 'pending', confirmed: 'success', failed: 'error', cancelled: 'neutral' } as const;

export default async function DepositStatusPage({ params }: { params: Promise<{ id: string }> }) {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  const id = (await params).id;
  let d = m ? await m.money.getDeposit(moneyActor, id) : null;
  if (!d) notFound();
  // MetaMask deposit: re-check a sent payment on the network (money is credited only after the server's check).
  const oc = d.provider === 'onchain' && d.providerRef && m?.onchain ? await m.onchain.checkout(d.providerRef) : null;
  if (oc && d.status === 'pending' && oc.status === 'confirming') {
    const r = await m!.onchain!.verify(oc.ref, null).catch(() => null);
    if (r?.ok && r.status === 'succeeded') { await m!.money.syncDeposit(moneyActor, 'onchain', oc.ref); d = (await m!.money.getDeposit(moneyActor, id))!; }
  }
  // Bank / e-wallet transfer: its pay page, until the customer says they paid.
  const mn = d.provider === 'manual' && d.providerRef && m ? await m.manual.checkout(d.providerRef) : null;
  // After a crypto payment is sent, or a transfer is reported as paid, it cannot be called back: cancel only before.
  const canCancel = (!oc || oc.status === 'pending') && (!mn || mn.status === 'waiting');
  const locale = await currentLocale();
  return (
    <div className="page">
      <header className="page__head"><a className="link small" href="/deposit">← {t(locale, 'dep.title')}</a><h1>{t(locale, 'dep.status.title')}</h1></header>
      <Card hero>
        <div className="stack">
          <StatusPill tone={tone[d.status]}>{t(locale, `dep.status.${d.status}`)}</StatusPill>
          <Money minor={d.amountMinor} currency={d.currency} size="lg" />
          <p className="small">{d.route ?? mn?.providerName ?? d.method} · {formatDateTime(d.createdAt, { locale })}</p>
          {mn?.status === 'submitted' && d.status === 'pending' ? <p>{t(locale, 'pay.bank.checking', { time: mn.processingTime })}</p> : null}
          {d.status === 'failed' && (mn?.failureReason ?? d.failureReason) ? <p className="small">{mn?.failureReason ?? d.failureReason}</p> : null}
          <div className="row">
            {d.status === 'pending' || d.status === 'created' ? (
              <>
                {oc ? <a className="h-btn h-btn--primary h-btn--md" href={`/pay/crypto/${oc.ref}`}>{t(locale, 'pay.crypto.pay')}</a> : null}
                {mn ? <a className="h-btn h-btn--primary h-btn--md" href={`/pay/bank/${mn.ref}`}>{t(locale, mn.status === 'waiting' ? 'pay.bank.title' : 'pay.bank.view')}</a> : null}
                <a className="h-btn h-btn--secondary h-btn--md" href={`/deposit/${d.id}`}>{t(locale, 'dep.refresh')}</a>
                {canCancel ? <form action={cancelDepositAction}><input type="hidden" name="id" value={d.id} /><button className="h-btn h-btn--ghost h-btn--md" type="submit">{t(locale, 'dep.status.cancelled')}</button></form> : null}
              </>
            ) : <a className="h-btn h-btn--primary h-btn--md" href="/deposit">{t(locale, 'dep.again')}</a>}
            <a className="h-btn h-btn--ghost h-btn--md" href="/history">{t(locale, 'hist.title')}</a>
          </div>
        </div>
      </Card>
    </div>
  );
}

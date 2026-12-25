import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, Card, Banner, Money, StatusPill, TextField } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, requireMoneyActor } from '@/lib/money';
import { submitBankAction, cancelDepositAction } from '../../../money-actions';

export const metadata: Metadata = { title: 'Pay by transfer', robots: { index: false } };

// Bank / e-wallet transfer checkout (owner, 2026-12-08). Only the deposit's owner can open it; anyone else gets
// "not found". The company account was copied into the checkout when it started, so later edits never change it.
export default async function BankCheckout({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, moneyActor } = await requireMoneyActor();
  const m = await money();
  const { ref } = await params;
  const c = m ? await m.manual.checkout(ref) : null;
  if (!c || c.userId !== user.id) notFound();
  const deposit = await m!.money.getDeposit(moneyActor, c.depositId);
  if (!deposit) notFound();
  const locale = await currentLocale();
  const q = await searchParams;
  type Key = Parameters<typeof t>[1];
  const err: Key | null = q.e === 'reference' ? 'pay.bank.badRef' : q.e === 'closed' ? 'pay.bank.closed' : null;
  const d = c.details;
  const facts: [Key, string | undefined][] = [
    ['pay.bank.bank', d.bankName], ['pay.bank.accountName', d.accountName], ['pay.bank.accountNumber', d.accountNumber],
    ['pay.bank.branch', d.branch], ['pay.bank.swift', d.swift], ['pay.bank.routing', d.routing],
  ];
  return (
    <div className="page">
      <header className="page__head"><a className="link small" href={`/deposit/${deposit.id}`}>← {t(locale, 'dep.status.title')}</a><h1>{t(locale, 'pay.bank.title')}</h1><p>{t(locale, 'pay.bank.lead')}</p></header>
      {err ? <Banner tone="error" title={t(locale, err)} /> : null}
      {c.status === 'waiting' ? (
        <Card hero>
          <div className="stack">
            <dl className="acct-facts">
              <div><dt>{t(locale, 'pay.bank.amount')}</dt><dd><Money minor={c.amountMinor} currency={c.currency} /></dd></div>
              <div><dt>{t(locale, 'pay.bank.method')}</dt><dd>{c.providerName}</dd></div>
              {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{t(locale, k)}</dt><dd className="num">{v}</dd></div>)}
              <div><dt>{t(locale, 'pay.bank.code')}</dt><dd className="num"><strong>{c.payCode}</strong></dd></div>
            </dl>
            <p>{t(locale, 'pay.bank.codeHint')}</p>
            {d.instructions ? <p className="small">{d.instructions}</p> : null}
            <Banner tone="info" title={t(locale, 'pay.bank.own')} />
            <form action={submitBankAction} className="stack">
              <input type="hidden" name="ref" value={c.ref} />
              <TextField label={t(locale, 'pay.bank.txn')} hint={t(locale, 'pay.bank.txnHint')} name="payer" maxLength={80} autoComplete="off" required />
              <div className="row">
                <button type="submit" className="h-btn h-btn--primary h-btn--lg">{t(locale, 'pay.bank.paid')}</button>
              </div>
            </form>
            <form action={cancelDepositAction}><input type="hidden" name="id" value={deposit.id} /><button className="h-btn h-btn--ghost h-btn--md" type="submit">{t(locale, 'pay.bank.cancel')}</button></form>
          </div>
        </Card>
      ) : (
        <Card hero>
          <div className="stack">
            <StatusPill tone={c.status === 'succeeded' ? 'success' : c.status === 'submitted' ? 'pending' : 'neutral'}>{t(locale, `pay.bank.st.${c.status}` as Key)}</StatusPill>
            <Money minor={c.amountMinor} currency={c.currency} size="lg" />
            <p className="small">{c.providerName} · {t(locale, 'pay.bank.code')} <span className="num">{c.payCode}</span>{c.payerReference ? ` · ${c.payerReference}` : ''}</p>
            {c.status === 'submitted' ? <p>{t(locale, 'pay.bank.checking', { time: c.processingTime })}</p> : null}
            {c.failureReason && c.status === 'failed' ? <p>{c.failureReason}</p> : null}
            <div className="row"><a className="h-btn h-btn--primary h-btn--md" href={`/deposit/${deposit.id}`}>{t(locale, 'pay.crypto.view')}</a></div>
          </div>
        </Card>
      )}
    </div>
  );
}

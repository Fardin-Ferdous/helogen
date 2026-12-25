import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { money, requireMoneyActor } from '@/lib/money';
import { walletChain } from '@/lib/wallet/networks';
import { CryptoPay } from './crypto-pay';

export const metadata: Metadata = { title: 'Pay with MetaMask', robots: { index: false } };

// MetaMask checkout (Phase 10 step 7). Only the deposit's owner can open it; anyone else gets "not found".
export default async function CryptoCheckout({ params }: { params: Promise<{ ref: string }> }) {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  const { ref } = await params;
  const c = m?.onchain ? await m.onchain.checkout(ref) : null;
  const deposit = c ? await m!.money.getDeposit(moneyActor, c.depositId) : null;
  if (!c || !deposit) notFound();
  const locale = await currentLocale();
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'pay.crypto.title')}</h1><p>{t(locale, 'pay.crypto.lead')}</p></header>
      <CryptoPay refId={c.ref} depositId={deposit.id} amountMinor={deposit.amountMinor.toString()} currency={deposit.currency}
        amountText={c.amountText} symbol={c.token.symbol} networkName={c.network.name} chainId={c.network.chainId} token={c.token.contract}
        toAddress={c.toAddress} amountUnits={c.amountUnits.toString()} testnet={c.network.testnet} explorerTxUrl={c.network.explorerTxUrl ?? null}
        chain={walletChain(c.network.chainId)} expiresAt={c.expiresAt.toISOString()} status={deposit.status === 'confirmed' ? 'succeeded' : deposit.status === 'pending' ? c.status : 'failed'} />
    </div>
  );
}

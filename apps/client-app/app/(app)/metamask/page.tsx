import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale, requireUser } from '@/lib/session';
import { controls } from '@/lib/controls';
import { walletChains } from '@/lib/wallet/networks';
import { MetaMaskWallet } from './metamask-wallet';

export const metadata: Metadata = { title: 'MetaMask wallet', robots: { index: false } };

// MetaMask wallet on real networks (owner's decision, 2026-12-08). Signed-in customers only; behind the
// 'wallet.metamask' flag. The page talks to the customer's own MetaMask; no server call moves money here.
export default async function MetaMaskPage() {
  await requireUser();
  if (!controls().flags.isOn('wallet.metamask')) notFound();
  const locale = await currentLocale();
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'wallet.mm.title')}</h1><p>{t(locale, 'wallet.mm.lead')}</p></header>
      <MetaMaskWallet chains={walletChains()} />
    </div>
  );
}

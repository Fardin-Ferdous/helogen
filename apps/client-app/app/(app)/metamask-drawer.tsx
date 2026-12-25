'use client';
// The MetaMask wallet in a panel from the right (owner 2026-12-13: "meta mask icon e click korle amar wallet on hobe
// dan pash theke"). The same wallet as /metamask, live with the customer's own MetaMask: address, balances, receive,
// send (signed in MetaMask). Nothing here holds a key; closing the panel keeps MetaMask connected.
import { useEffect, useRef } from 'react';
import { useUI } from '@helogen/ui';
import type { WalletChain } from '@/lib/wallet/core';
import { MetaMaskWallet } from './metamask/metamask-wallet';

export function MetaMaskDrawer({ chains, onClose }: { chains: WalletChain[]; onClose: () => void }) {
  const { t } = useUI();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; back?.focus?.(); };
  }, [onClose]);
  return (
    <div className="mm-drawer" role="presentation">
      <button type="button" className="mm-drawer__scrim" aria-label={t('wallet.mm.close')} tabIndex={-1} onClick={onClose} />
      <div className="mm-drawer__panel" role="dialog" aria-modal="true" aria-labelledby="mm-drawer-title" tabIndex={-1} ref={panel}>
        <header className="mm-drawer__head">
          <img src="/brand/metamask-fox.svg" alt="" width={28} height={28} />
          <h2 id="mm-drawer-title">{t('wallet.mm.title')}</h2>
          <a className="mm-drawer__full" href="/metamask">{t('wallet.mm.fullPage')}</a>
          <button type="button" className="mm-drawer__x" aria-label={t('wallet.mm.close')} onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div className="mm-drawer__body">
          <MetaMaskWallet chains={chains} autoOpen />
        </div>
      </div>
    </div>
  );
}

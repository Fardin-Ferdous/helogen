'use client';
// MetaMask payment (Phase 10 step 7). Built only from design-system components and existing layout classes (UI lock).
// MetaMask sends the token straight from the customer's wallet to the company's public address; this page never
// sees a key or seed phrase. Money is credited only after the SERVER has checked the transaction on the network.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, Card, Money, StateView, TextField, useUI } from '@helogen/ui';
import { findMetaMask, switchOrAddChain, toHexChain, type Eip1193, type WalletChain } from '@/lib/wallet/core';

interface Props {
  refId: string; depositId: string; amountMinor: string; currency: string;
  amountText: string; symbol: string; networkName: string; chainId: number; token: string; toAddress: string; amountUnits: string;
  testnet: boolean; explorerTxUrl: string | null; expiresAt: string; status: 'pending' | 'confirming' | 'succeeded' | 'failed' | 'expired';
  /** Network data so MetaMask can add the network when it does not know it yet (null: switch only). */
  chain: WalletChain | null;
}
type Eth = Eip1193;
type Phase = 'ready' | 'sending' | 'checking' | 'confirming' | 'done' | 'closed';

const HASH = /^0x[0-9a-fA-F]{64}$/;
const word = (n: bigint) => n.toString(16).padStart(64, '0');

export function CryptoPay(p: Props) {
  const { t, locale } = useUI();
  const [phase, setPhase] = useState<Phase>(p.status === 'succeeded' ? 'done' : p.status === 'confirming' ? 'confirming' : p.status === 'pending' ? 'ready' : 'closed');
  const [hash, setHash] = useState('');
  const [note, setNote] = useState<{ tone: 'error' | 'pending'; text: string } | null>(null);
  const [conf, setConf] = useState<{ n: number; need: number } | null>(null);
  const [online, setOnline] = useState(true);
  const [hasWallet, setHasWallet] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wallet = useRef<Eth | null>(null);
  const url = `/api/deposits/crypto/${encodeURIComponent(p.refId)}`;

  useEffect(() => {
    // MetaMask itself (EIP-6963), not whichever wallet holds window.ethereum.
    void findMetaMask(window as unknown as Parameters<typeof findMetaMask>[0]).then((f) => { wallet.current = f?.provider ?? null; setHasWallet(Boolean(f)); });
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  const apply = useCallback((b: { ok: boolean; status?: string; depositStatus?: string; confirmations?: number; need?: number; message?: string }) => {
    if (!b.ok) { setNote({ tone: 'error', text: b.message ?? t('pay.crypto.walletErr') }); return; }
    setNote(null);
    if (b.depositStatus === 'confirmed') { setPhase('done'); return; }
    if (b.status === 'failed' || b.status === 'expired') { setPhase('closed'); return; }
    if (b.status === 'confirming' || b.status === 'succeeded') { setPhase('confirming'); setConf({ n: b.confirmations ?? 0, need: b.need ?? 0 }); }
  }, [t]);

  // While a payment is confirming, ask the server again every 5 seconds (paused while the tab is hidden or offline).
  useEffect(() => {
    if (phase !== 'confirming') return;
    let alive = true;
    const tick = async () => {
      timer.current = null;
      if (!document.hidden && navigator.onLine) {
        try {
          const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
          if (r.status === 401) { window.location.assign('/login'); return; }
          if (r.ok) apply(await r.json());
        } catch { /* offline banner covers it */ }
      }
      if (alive) timer.current = setTimeout(tick, 5_000);
    };
    void tick();
    return () => { alive = false; if (timer.current) clearTimeout(timer.current); };
  }, [phase, url, apply]);

  const submit = useCallback(async (txHash: string) => {
    setPhase('checking');
    try {
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ txHash }) });
      if (r.status === 401) { window.location.assign('/login'); return; }
      const b = await r.json();
      apply(b);
      if (!b.ok) setPhase('ready');
    } catch {
      setNote({ tone: 'error', text: t('pay.crypto.walletErr') });
      setPhase('ready');
    }
  }, [url, apply, t]);

  const payWithMetaMask = useCallback(async () => {
    const eth = wallet.current;
    if (!eth) { setNote({ tone: 'error', text: t('pay.crypto.noWallet') }); return; }
    setPhase('sending'); setNote(null);
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      if (p.chain && p.chain.chainId === p.chainId) await switchOrAddChain(eth, p.chain);
      else await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChain(p.chainId) }] });
      // ERC-20 transfer(to, amount): the amount and address come from the server's checkout, not from typing.
      const data = `0xa9059cbb${word(BigInt(p.toAddress))}${word(BigInt(p.amountUnits))}`;
      const tx = (await eth.request({ method: 'eth_sendTransaction', params: [{ from: accounts[0], to: p.token, data }] })) as string;
      if (typeof tx !== 'string' || !HASH.test(tx)) throw new Error('no hash');
      setHash(tx);
      await submit(tx);
    } catch (e) {
      const code = (e as { code?: number }).code;
      setNote({ tone: 'error', text: t(code === 4001 ? 'pay.crypto.rejected' : 'pay.crypto.walletErr') });
      setPhase('ready');
    }
  }, [p.chainId, p.chain, p.toAddress, p.amountUnits, p.token, submit, t]);

  if (phase === 'done') {
    return (
      <Card>
        <StateView state="success" title={t('pay.crypto.done')} action={<Button onClick={() => window.location.assign(`/deposit/${p.depositId}`)}>{t('pay.crypto.view')}</Button>} />
      </Card>
    );
  }
  if (phase === 'closed') {
    return (
      <Card>
        <StateView state="empty" title={t('pay.crypto.closed')} action={<Button onClick={() => window.location.assign(`/deposit/${p.depositId}`)}>{t('pay.crypto.view')}</Button>} />
      </Card>
    );
  }
  const busy = phase === 'sending' || phase === 'checking';
  const expires = new Date(p.expiresAt).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="stack">
      {!online ? <Banner tone="pending" title={t('term.offline.title')}>{t('term.offline.text')}</Banner> : null}
      {p.testnet ? <Banner tone="info" title={t('pay.crypto.test')} /> : null}
      <Banner tone="info" title={t('pay.crypto.never')} />
      {note ? <Banner tone={note.tone} title={note.text} /> : null}
      {phase === 'confirming' && conf ? <Banner tone="pending" title={t('pay.crypto.waiting', { n: String(conf.n), need: String(conf.need) })} /> : null}
      <Card hero>
        <div className="stack">
          <dl className="acct-facts">
            <div><dt>{t('pay.crypto.send')}</dt><dd>{p.amountText} {p.symbol}</dd></div>
            <div><dt>{t('pay.crypto.network')}</dt><dd>{p.networkName}</dd></div>
            <div><dt>{t('pay.crypto.to')}</dt><dd>{p.toAddress}</dd></div>
            <div><dt>{t('pay.crypto.credit')}</dt><dd><Money minor={BigInt(p.amountMinor)} currency={p.currency} /></dd></div>
          </dl>
          <p>{t('pay.crypto.exact')} {t('pay.crypto.expires', { time: expires })}</p>
          {phase !== 'confirming' ? (
            <>
              <Button variant="primary" size="lg" loading={busy} disabled={busy || !online} onClick={payWithMetaMask}>{t('pay.crypto.pay')}</Button>
              {!hasWallet ? <p>{t('pay.crypto.noWallet')}</p> : null}
              <TextField label={t('pay.crypto.hash')} hint={t('pay.crypto.hashHint')} value={hash} maxLength={66} autoComplete="off" spellCheck={false}
                onChange={(e) => setHash(e.target.value.trim().slice(0, 66))} />
              <Button variant="secondary" disabled={busy || !online || !HASH.test(hash)} loading={phase === 'checking'} onClick={() => submit(hash)}>{t('pay.crypto.check')}</Button>
            </>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

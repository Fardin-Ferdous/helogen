'use client';
// MetaMask wallet (real networks). Built only from design-system components and existing layout classes (UI lock).
// Every transaction is built here and signed and sent by MetaMask after the customer confirms it there. The page
// never sees, asks for or keeps a private key, seed phrase or password.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Card, CoinOnNetwork, DataTable, SelectField, StateView, StatusPill, TextField, useUI } from '@helogen/ui';
import { useMetaMask } from '@/lib/wallet/use-metamask';
import {
  readBalances, prepareSend, estimateFee, sendPrepared, txState, checksumAddress, formatUnits, explorerAddressUrl, explorerTxUrl,
  errorKind, quietError, METAMASK_OPEN_EVENT, type Balance, type WalletChain, type WalletErr,
} from '@/lib/wallet/core';

interface Tx { hash: string; chainId: number; amountText: string; symbol: string; to: string; status: 'pending' | 'success' | 'failed'; confirmations: number }
const FINAL_CONFIRMATIONS = 3;

/** autoOpen: ask MetaMask to show itself as soon as it is ready (the top-bar panel). */
export function MetaMaskWallet({ chains, autoOpen = false }: { chains: WalletChain[]; autoOpen?: boolean }) {
  const { t } = useUI();
  const mm = useMetaMask();
  const [online, setOnline] = useState(true);
  const [pick, setPick] = useState(String(chains[0]?.chainId ?? ''));
  const [balances, setBalances] = useState<Balance[] | null>(null);
  const [balState, setBalState] = useState<'loading' | 'success' | 'partial' | 'error'>('loading');
  const [asset, setAsset] = useState('native');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState<bigint | null>(null);
  const [sendErr, setSendErr] = useState<WalletErr | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'pending' | 'error'; key: 'wallet.mm.sent' | 'wallet.mm.done' | 'wallet.mm.failedTx' | 'wallet.mm.copied' } | null>(null);
  const [txs, setTxs] = useState<Tx[]>([]);
  const sendLock = useRef(false);

  // The top-bar MetaMask button: show MetaMask on arrival (?open=1) and each time it is pressed on this page.
  const opened = useRef(false);
  const ready = mm.state.status === 'connected' || mm.state.status === 'disconnected';
  const { open } = mm;
  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    if (autoOpen) { void open(); return; }
    const url = new URL(window.location.href);
    if (url.searchParams.get('open') !== '1') return;
    url.searchParams.delete('open');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    void open();
  }, [ready, open, autoOpen]);
  useEffect(() => {
    const on = () => { void open(); };
    window.addEventListener(METAMASK_OPEN_EVENT, on);
    return () => window.removeEventListener(METAMASK_OPEN_EVENT, on);
  }, [open]);
  const connected = mm.state.status === 'connected' ? mm.state : null;
  const account = connected?.account ?? null;
  const chain = useMemo(() => chains.find((c) => c.chainId === connected?.chainId) ?? null, [chains, connected?.chainId]);

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  // Live balances: on connect, account change, network change, every 15 s while the tab is open, and after a transaction.
  const refresh = useCallback(async () => {
    const p = mm.provider.current;
    if (!p || !account || !chain) { setBalances(null); return; }
    setBalState('loading');
    try {
      const b = await readBalances(p, account, chain);
      const missing = b.filter((x) => x.units === null).length;
      setBalances(b);
      setBalState(missing === 0 ? 'success' : missing === b.length ? 'error' : 'partial');
    } catch { setBalState('error'); }
  }, [mm.provider, account, chain]);
  useEffect(() => {
    void refresh();
    const id = setInterval(() => { if (!document.hidden && navigator.onLine) void refresh(); }, 15_000);
    return () => clearInterval(id);
  }, [refresh]);
  useEffect(() => { setAsset('native'); setFee(null); setSendErr(null); }, [account, chain]);
  // Coming back to the tab: fresh balances at once (MetaMask may have sent or received meanwhile).
  useEffect(() => {
    const back = () => { if (!document.hidden && navigator.onLine) void refresh(); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [refresh]);
  // The network list always shows the network MetaMask is on.
  useEffect(() => { if (connected?.chainId && chains.some((c) => c.chainId === connected.chainId)) setPick(String(connected.chainId)); }, [connected?.chainId, chains]);
  // Short notes go away by themselves ("Sent" stays until the network answers).
  useEffect(() => {
    if (!notice || notice.key === 'wallet.mm.sent') return;
    const id = setTimeout(() => setNotice(null), 5_000);
    return () => clearTimeout(id);
  }, [notice]);
  /** Picking a network switches MetaMask to it at once; if MetaMask says no, the list goes back. */
  const { switchTo } = mm;
  const connectedChain = connected?.chainId ?? null;
  const choose = useCallback(async (value: string) => {
    setPick(value);
    const target = chains.find((c) => String(c.chainId) === value);
    if (!target || target.chainId === connectedChain) return;
    const ok = await switchTo(target);
    if (!ok && connectedChain) setPick(String(connectedChain));
  }, [chains, connectedChain, switchTo]);

  const selected = asset === 'native' ? null : asset;
  const balanceOf = balances?.find((b) => (selected === null ? b.contract === null : b.contract === selected)) ?? null;

  // Fee estimate (from MetaMask's node) once the form is filled in correctly.
  useEffect(() => {
    setFee(null);
    const p = mm.provider.current;
    if (!p || !account || !chain || !to || !amount) return;
    let prepared;
    try { prepared = prepareSend({ account, walletChainId: chain.chainId, chain, asset: selected, to, amount, balance: balanceOf?.units ?? null }); } catch { return; }
    let alive = true;
    const id = setTimeout(() => { void estimateFee(p, prepared.tx).then((f) => { if (alive) setFee(f); }); }, 400);
    return () => { alive = false; clearTimeout(id); };
  }, [mm.provider, account, chain, selected, to, amount, balanceOf?.units]);

  const send = useCallback(async () => {
    const p = mm.provider.current;
    if (sendLock.current || !p || !account) return; // one send at a time: double clicks do nothing
    setSendErr(null); setNotice(null);
    let prepared;
    try {
      if (!chain) throw new Error('wrong chain');
      prepared = prepareSend({ account, walletChainId: chain.chainId, chain, asset: selected, to, amount, balance: balanceOf?.units ?? null });
    } catch (e) { setSendErr(chain ? errorKind(e) : 'wrong_chain'); return; }
    sendLock.current = true; setSending(true);
    try {
      const hash = await sendPrepared(p, prepared);
      setTxs((list) => [{ hash, chainId: chain!.chainId, amountText: formatUnits(prepared.units, prepared.decimals, 8), symbol: prepared.symbol, to: to.trim(), status: 'pending', confirmations: 0 }, ...list.filter((x) => x.hash !== hash)]);
      setAmount('');
      setNotice({ tone: 'pending', key: 'wallet.mm.sent' });
    } catch (e) {
      setSendErr(quietError(errorKind(e))); // closing MetaMask just cancels: no message
    } finally { sendLock.current = false; setSending(false); }
  }, [mm.provider, account, chain, selected, to, amount, balanceOf?.units]);

  // Follow each transaction on the network MetaMask is on until it has enough confirmations.
  useEffect(() => {
    const p = mm.provider.current;
    const open = txs.filter((x) => x.chainId === connected?.chainId && (x.status === 'pending' || (x.status === 'success' && x.confirmations < FINAL_CONFIRMATIONS)));
    if (!p || open.length === 0) return;
    let alive = true;
    const id = setTimeout(async () => {
      for (const x of open) {
        try {
          const s = await txState(p, x.hash);
          if (!alive || s.status === 'pending') continue;
          setTxs((list) => list.map((y) => (y.hash === x.hash ? { ...y, status: s.status, confirmations: s.confirmations } : y)));
          if (x.status === 'pending') {
            setNotice({ tone: s.status === 'success' ? 'success' : 'error', key: s.status === 'success' ? 'wallet.mm.done' : 'wallet.mm.failedTx' });
            void refresh();
          }
        } catch { /* network hiccup: try again on the next tick */ }
      }
    }, 4_000);
    return () => { alive = false; clearTimeout(id); };
  }, [txs, mm.provider, connected?.chainId, refresh]);

  const copy = useCallback(async () => {
    if (!account) return;
    try { await navigator.clipboard.writeText(checksumAddress(account)); setNotice({ tone: 'success', key: 'wallet.mm.copied' }); } catch { /* the address is on screen to copy by hand */ }
  }, [account]);

  if (chains.length === 0) return <Card><StateView state="empty" title={t('wallet.mm.none')} /></Card>;
  if (mm.state.status === 'detecting') return <Card><StateView state="loading" /></Card>;
  if (mm.state.status === 'missing') {
    return (
      <Card>
        <StateView state="empty" title={t('wallet.mm.missing')} message={t('wallet.mm.missingText')}
          action={<a className="h-btn h-btn--primary h-btn--md" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">{t('wallet.mm.install')}</a>} />
      </Card>
    );
  }

  const banners = (
    <>
      {!online ? <Banner tone="pending" title={t('term.offline.title')}>{t('term.offline.text')}</Banner> : null}
      {mm.waiting ? <Banner tone="pending" title={t('wallet.mm.finishInMetaMask')}>{t('wallet.mm.finishInMetaMaskText')}</Banner> : null}
      {mm.error ? <Banner tone="error" title={t(`wallet.mm.err.${mm.error}`)} /> : null}
      {notice ? <Banner tone={notice.tone} title={t(notice.key)} /> : null}
    </>
  );

  if (!connected) {
    return (
      <div className="stack">
        {banners}
        <Card title={t('wallet.mm.connectTitle')}>
          <div className="stack">
            <p>{t('wallet.mm.connectText')}</p>
            <div className="row"><Button variant="primary" size="lg" loading={mm.busy} disabled={mm.busy || !online} onClick={() => { void mm.connect(); }}>{t('wallet.mm.connect')}</Button></div>
          </div>
        </Card>
      </div>
    );
  }

  const pickChain = chains.find((c) => String(c.chainId) === pick) ?? null;
  const shown = checksumAddress(connected.account);
  const assetOptions = chain ? [{ value: 'native', label: chain.native.symbol }, ...chain.tokens.map((x) => ({ value: x.contract, label: x.symbol }))] : [];
  const columns = [
    { key: 'amount', header: t('wallet.mm.col.amount'), cell: (x: Tx) => `${x.amountText} ${x.symbol}`, numeric: true },
    { key: 'to', header: t('wallet.mm.col.to'), cell: (x: Tx) => `${x.to.slice(0, 6)}…${x.to.slice(-4)}` },
    { key: 'status', header: t('wallet.mm.col.status'), cell: (x: Tx) => {
      if (x.status === 'pending' && x.chainId !== connected.chainId) return <StatusPill tone="neutral">{t('wallet.mm.tx.other', { network: chains.find((c) => c.chainId === x.chainId)?.name ?? '' })}</StatusPill>;
      return x.status === 'pending' ? <StatusPill tone="pending">{t('wallet.mm.tx.pending')}</StatusPill>
        : x.status === 'success' ? <StatusPill tone="success">{t('wallet.mm.tx.success', { n: String(x.confirmations) })}</StatusPill>
        : <StatusPill tone="error">{t('wallet.mm.tx.failed')}</StatusPill>;
    } },
    { key: 'hash', header: t('wallet.mm.col.hash'), cell: (x: Tx) => {
      const c = chains.find((y) => y.chainId === x.chainId);
      const href = c ? explorerTxUrl(c, x.hash) : null;
      const text = `${x.hash.slice(0, 10)}…${x.hash.slice(-6)}`;
      return href ? <a className="link" href={href} target="_blank" rel="noopener noreferrer">{text}</a> : text;
    } },
  ] as const;
  const addrUrl = chain ? explorerAddressUrl(chain, shown) : null;

  return (
    <div className="stack">
      {banners}
      {/* Owner 2026-12-13: one clean wallet card (fox, address, network, status), then coin tiles. */}
      <section className="mmw" aria-label={t('wallet.mm.title')}>
        <div className="mmw-top">
          <span className="mmw-fox" aria-hidden="true"><img src="/brand/metamask-fox.svg" alt="" width={30} height={30} /></span>
          <div className="mmw-id">
            <span className="mmw-label">{t('wallet.mm.account')}</span>
            <span className="mmw-addr h-num" title={shown}>{`${shown.slice(0, 6)}…${shown.slice(-4)}`}</span>
          </div>
          <StatusPill tone="success">{t('wallet.mm.connected')}</StatusPill>
          <div className="mmw-actions">
            <button type="button" className="mmw-chip" onClick={copy}>{t('wallet.mm.copy')}</button>
            <button type="button" className="mmw-chip mmw-chip--quiet" onClick={mm.disconnect}>{t('wallet.mm.disconnect')}</button>
          </div>
        </div>
        <div className="mmw-net">
          <SelectField label={t('wallet.mm.pickNetwork')} value={pick} disabled={mm.busy || !online} onChange={(e) => { void choose(e.target.value); }}
            options={chains.map((c) => ({ value: String(c.chainId), label: c.name }))} />
          {!chain ? (
            <Button variant="primary" loading={mm.busy} disabled={mm.busy || !online || !pickChain}
              onClick={() => { if (pickChain) void mm.switchTo(pickChain); }}>{t('wallet.mm.switch')}</Button>
          ) : null}
        </div>
        {!chain ? <Banner tone="pending" title={t('wallet.mm.unsupported')} /> : null}

        {chain ? (
          <div className="mmw-bal">
            <div className="mmw-bal__head">
              <h2>{t('wallet.mm.balances')}</h2>
              <button type="button" className="mmw-chip" onClick={() => { void refresh(); }} disabled={!online}>{t('wallet.mm.refresh')}</button>
            </div>
            {balState === 'loading' && !balances ? <StateView state="loading" skeletonRows={2} /> : (
              <>
                {balState === 'partial' ? <Banner tone="pending" title={t('wallet.mm.balancePartial')} /> : null}
                {balState === 'error' ? <Banner tone="error" title={t('wallet.mm.balanceError')} /> : null}
                <ul className="mmw-coins">
                  {(balances ?? []).map((b) => (
                    <li key={b.contract ?? 'native'}>
                      <CoinOnNetwork coin={b.symbol} network={b.contract ? chain.native.symbol : null} size={36} />
                      <span className="mmw-coin__sym">{b.symbol}</span>
                      <span className="mmw-coin__amt h-num">{b.units === null ? '—' : formatUnits(b.units, b.decimals, 6)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : null}
      </section>

      {chain ? (
        <>
          <Card title={t('wallet.mm.receive')}>
            <div className="stack">
              <p>{t('wallet.mm.receiveText', { network: chain.name })}</p>
              <div className="mmw-recv">
                <code className="mmw-recv__addr h-num">{shown.match(/.{1,14}/g)!.map((part, i) => <span key={i}>{part}<wbr /></span>)}</code>
                <button type="button" className="mmw-chip" onClick={copy}>{t('wallet.mm.copy')}</button>
              </div>
              {addrUrl ? <a className="mmw-link" href={addrUrl} target="_blank" rel="noopener noreferrer">{t('wallet.mm.explorer')}</a> : null}
            </div>
          </Card>

          <Card title={t('wallet.mm.send')}>
            <div className="stack">
              {sendErr ? <Banner tone="error" title={t(`wallet.mm.err.${sendErr}`)} /> : null}
              <SelectField label={t('wallet.mm.asset')} value={asset} onChange={(e) => setAsset(e.target.value)} options={assetOptions} />
              <TextField label={t('wallet.mm.to')} hint={t('wallet.mm.toHint')} value={to} maxLength={42} autoComplete="off" spellCheck={false}
                onChange={(e) => setTo(e.target.value.trim().slice(0, 42))} />
              <TextField label={t('wallet.mm.amount')} numeric inputMode="decimal" value={amount} maxLength={40} autoComplete="off"
                hint={balanceOf && balanceOf.units !== null ? t('wallet.mm.available', { amount: formatUnits(balanceOf.units, balanceOf.decimals, 8), symbol: balanceOf.symbol }) : undefined}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, '').slice(0, 40))} />
              {fee !== null ? <p>{t('wallet.mm.fee', { fee: formatUnits(fee, chain.native.decimals, 8), symbol: chain.native.symbol })}</p> : null}
              <div className="row">
                <Button variant="primary" size="lg" loading={sending} disabled={sending || !online || !to || !amount} onClick={send}>{t('wallet.mm.sendBtn')}</Button>
              </div>
            </div>
          </Card>
        </>
      ) : null}

      <Card title={t('wallet.mm.history')}>
        <div className="stack">
          <p>{t('wallet.mm.historyNote')}</p>
          <DataTable caption={t('wallet.mm.history')} columns={columns} rows={txs} rowKey={(x) => x.hash}
            emptyTitle={t('wallet.mm.noTx')} emptyText={t('wallet.mm.noTxText')} />
        </div>
      </Card>
    </div>
  );
}

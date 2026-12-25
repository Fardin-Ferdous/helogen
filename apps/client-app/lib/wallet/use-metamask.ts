'use client';
// React side of the MetaMask wallet: finds the extension, restores an earlier connection without a popup, and
// follows MetaMask's own events (account changed, network changed, disconnected) so the page is always current.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  findMetaMask, silentAccount, currentChain, connect as connectWallet, disconnect as disconnectWallet, switchOrAddChain,
  chainIdOf, isAddress, errorKind, quietError, showAccounts, type Eip1193, type WalletChain, type WalletErr,
} from './core';

export type MetaMaskState =
  | { status: 'detecting' }
  | { status: 'missing' }
  | { status: 'disconnected' }
  | { status: 'connecting' }
  | { status: 'connected'; account: string; chainId: number | null };

export function useMetaMask() {
  const [state, setState] = useState<MetaMaskState>({ status: 'detecting' });
  const [error, setError] = useState<WalletErr | null>(null);
  const [busy, setBusy] = useState(false);
  /** A connect request is already open in MetaMask (its window is closed or hidden): the customer must finish it there. */
  const [waiting, setWaiting] = useState(false);
  const provider = useRef<Eip1193 | null>(null);
  const current = useRef<MetaMaskState>(state);
  current.current = state;

  useEffect(() => {
    let alive = true;
    let p: Eip1193 | null = null;
    const onAccounts = (...a: unknown[]) => {
      const list = a[0];
      const acc = Array.isArray(list) && isAddress(list[0]) ? String(list[0]).toLowerCase() : null;
      // An empty list while a connect is under way (MetaMask unlocking) is not a disconnect.
      setState((s) => (acc ? { status: 'connected', account: acc, chainId: s.status === 'connected' ? s.chainId : null } : s.status === 'connecting' ? s : { status: 'disconnected' }));
      if (acc && p) void currentChain(p).then((chainId) => alive && setState((s) => (s.status === 'connected' ? { ...s, chainId } : s)), () => undefined);
    };
    const onChain = (...a: unknown[]) => {
      const chainId = chainIdOf(a[0]);
      setState((s) => (s.status === 'connected' ? { ...s, chainId } : s));
    };
    // MetaMask lost / regained its link to the network: ask again instead of dropping the customer's connection.
    const recheck = () => {
      if (!p) return;
      const q = p;
      setTimeout(() => {
        void silentAccount(q).then(async (account) => {
          if (!alive) return;
          if (!account) { setState((s) => (s.status === 'connected' ? { status: 'disconnected' } : s)); return; }
          const chainId = await currentChain(q).catch(() => null);
          if (alive) setState((s) => (s.status === 'connecting' ? s : { status: 'connected', account, chainId }));
        }, () => undefined);
      }, 1_000);
    };
    const onDisconnect = recheck;
    const onConnect = recheck;
    void (async () => {
      const found = await findMetaMask(window as unknown as Parameters<typeof findMetaMask>[0]);
      if (!alive) return;
      if (!found) { setState({ status: 'missing' }); return; }
      p = found.provider;
      provider.current = p;
      p.on?.('accountsChanged', onAccounts);
      p.on?.('chainChanged', onChain);
      p.on?.('disconnect', onDisconnect);
      p.on?.('connect', onConnect);
      try {
        const account = await silentAccount(p);
        const chainId = account ? await currentChain(p) : null;
        if (alive) setState(account ? { status: 'connected', account, chainId } : { status: 'disconnected' });
      } catch {
        if (alive) setState({ status: 'disconnected' });
      }
    })();
    return () => {
      alive = false;
      p?.removeListener?.('accountsChanged', onAccounts);
      p?.removeListener?.('chainChanged', onChain);
      p?.removeListener?.('disconnect', onDisconnect);
      p?.removeListener?.('connect', onConnect);
    };
  }, []);

  // One connect attempt at a time. A newer attempt (or a cancel) makes older answers from MetaMask count for nothing
  // unless they bring an account, which is always welcome.
  const attempt = useRef(0);
  const cancelAttempt = useCallback(() => {
    attempt.current += 1;
    setWaiting(false);
    setBusy(false);
    setState((s) => (s.status === 'connecting' ? { status: 'disconnected' } : s));
  }, []);

  /** Account shared already (e.g. approved in MetaMask while the page waited)? Then connect without a popup. */
  const checkSilently = useCallback(async () => {
    const p = provider.current;
    if (!p) return false;
    try {
      const account = await silentAccount(p);
      if (!account) return false;
      const chainId = await currentChain(p);
      attempt.current += 1; setBusy(false); setError(null);
      setState({ status: 'connected', account, chainId });
      return true;
    } catch { return false; }
  }, []);

  const connect = useCallback(async () => {
    const p = provider.current;
    if (!p) return;
    const mine = ++attempt.current;
    setError(null); setBusy(true); setState({ status: 'connecting' });
    try {
      const r = await connectWallet(p);
      attempt.current += 1; setBusy(false); setError(null);
      setState({ status: 'connected', account: r.account, chainId: r.chainId });
    } catch (e) {
      if (mine !== attempt.current) return; // cancelled or replaced meanwhile
      const kind = errorKind(e);
      if (kind === 'pending_request') {
        // An older request is still open in MetaMask (popup closed or page left while it was open). No error on
        // screen, only a note to finish it in MetaMask; it connects as soon as it is approved there, else the page goes
        // back to "Connect" quietly.
        setWaiting(true);
        const until = Date.now() + 30_000;
        while (mine === attempt.current && Date.now() < until) {
          await new Promise((r) => setTimeout(r, 1_500));
          if (mine !== attempt.current) { setWaiting(false); return; }
          if (await checkSilently()) { setWaiting(false); return; }
        }
        setWaiting(false);
        if (mine === attempt.current) cancelAttempt();
        return;
      }
      setBusy(false);
      setError(quietError(kind));
      setState({ status: 'disconnected' });
    }
  }, [checkSilently, cancelAttempt]);

  // Coming back to the page (MetaMask popup closed, tab switched back) while connecting: connect if it was approved,
  // else treat it as cancelled so the page never stays stuck. Old error messages go away too.
  useEffect(() => {
    const back = () => {
      if (document.hidden) return;
      setError(null);
      if (current.current.status === 'connected') setBusy(false); // a network switch left open in MetaMask: unlock the page
      if (current.current.status === 'connecting') void checkSilently().then((ok) => { if (!ok) setTimeout(() => { void checkSilently().then((ok2) => { if (!ok2) cancelAttempt(); }); }, 800); });
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [checkSilently, cancelAttempt]);

  // An error message never stays for long.
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 8_000);
    return () => clearTimeout(id);
  }, [error]);
  /** Shows MetaMask: the connect request when not connected, else MetaMask's account picker. */
  const open = useCallback(async () => {
    const p = provider.current;
    if (!p) return;
    if (current.current.status !== 'connected') { await connect(); return; }
    setError(null);
    try {
      const account = await showAccounts(p);
      const chainId = await currentChain(p);
      setState(account ? { status: 'connected', account, chainId } : { status: 'disconnected' });
    } catch (e) {
      const kind = errorKind(e);
      if (kind === 'pending_request') { setWaiting(true); setTimeout(() => setWaiting(false), 10_000); }
      else setError(quietError(kind));
    }
  }, [connect]);
  const disconnect = useCallback(async () => {
    const p = provider.current;
    attempt.current += 1; setBusy(false); setError(null);
    if (p) await disconnectWallet(p);
    setState({ status: 'disconnected' });
  }, []);

  const switchTo = useCallback(async (chain: WalletChain) => {
    const p = provider.current;
    if (!p) return false;
    setError(null); setBusy(true);
    try {
      await switchOrAddChain(p, chain);
      const chainId = await currentChain(p);
      setState((s) => (s.status === 'connected' ? { ...s, chainId } : s));
      return true;
    } catch (e) {
      setError(quietError(errorKind(e)));
      return false;
    } finally { setBusy(false); }
  }, []);

  return { state, error, setError, busy, waiting, provider, connect, open, disconnect, switchTo };
}

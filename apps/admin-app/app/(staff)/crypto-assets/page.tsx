import type { Metadata } from 'next';
import { Card, Banner, StatusPill, coinCode, baseOf, networkCode, assetMark, networkMark } from '@helogen/ui';
import { MAINNET_CONFIG } from '@helogen/money';
import { checksumAddress } from '@helogen/money/keccak';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { when } from '@/lib/readiness-ui';
import { ActionForm, Submit } from '../../components/forms';
import { recheckCryptoAssetsAction } from '../../crypto-actions';

export const metadata: Metadata = { title: 'Crypto assets' };
type NetResult = { network: string; chainId: number; answered: number | null; ok: boolean; tokens: { symbol: string; contract: string; onChainSymbol: string | null; decimals: number | null; ok: boolean }[] };

// Crypto assets and networks (owner's final brief, 2026-12-12): one list of every chain and token contract the
// customer site sends to and credits from, with the on-chain proof. Read-only on purpose: a token is its chain id +
// contract (never its ticker), and a wrong contract would credit the wrong token, so contracts change only in code,
// after the same on-chain check, and a test keeps the wallet page and the deposit checker on the same list.
export default async function CryptoAssets() {
  await requireStaff('payments.settings');
  const s = (await services())!;
  const [events, symbols] = await Promise.all([
    s.readiness.events('wallet', 20),
    s.query(`SELECT symbol, name, enabled FROM market_symbols WHERE category = 'crypto' ORDER BY sort_order, symbol`, []),
  ]);
  const last = events.find((e) => e.kind === 'check') ?? null;
  const nets = ((last?.data as Record<string, { networks?: NetResult[] }> | undefined)?.wallet_onchain?.networks) ?? [];
  const result = (chainId: number, contract: string) => {
    const n = nets.find((x) => x.chainId === chainId);
    const t = n?.tokens.find((x) => x.contract === contract);
    return n && t ? { ok: t.ok && n.answered === n.chainId, t } : null;
  };
  const coins = symbols.map((r) => { const symbol = String(r.symbol); return { symbol, name: String(r.name), enabled: Boolean(r.enabled), base: baseOf(symbol), logo: coinCode(baseOf(symbol)) }; });
  const missing = coins.filter((c) => !c.logo);

  return (
    <>
      <h1>Crypto assets</h1>
      <p className="small">Every network and token contract the customer site uses for MetaMask deposits and the wallet page. A token is known by its network and contract address, never by its name. Contracts change only in code, after an on-chain check.</p>
      {nets.some((n) => !n.ok) ? <Banner tone="error" title="Last on-chain check found a problem">{nets.filter((n) => !n.ok).map((n) => <p key={n.chainId} className="small">{n.network}: {n.answered === null ? 'the public RPC did not answer' : n.answered !== n.chainId ? `RPC answered chain ${n.answered}` : 'a token contract did not match'}.</p>)}</Banner> : null}
      <Card title="Networks" actions={
        <ActionForm action={recheckCryptoAssetsAction} className="inline-form">
          <Submit variant="secondary">Re-check on chain</Submit>
        </ActionForm>
      }>
        <p className="small">{last ? <>Last checked {when(last.at)}.</> : 'Not checked yet.'} The check only reads public data (chain id, token name and decimals).</p>
        <table className="tbl">
          <thead><tr><th>Network</th><th>Chain ID</th><th>Confirmations</th><th>Public RPC</th><th>Explorer</th><th>Logo</th><th>On chain</th></tr></thead>
          <tbody>{MAINNET_CONFIG.networks.map((n) => {
            const r = nets.find((x) => x.chainId === n.chainId);
            const logo = networkCode(n.family);
            return (
              <tr key={n.key}>
                <td><strong>{n.name}</strong></td>
                <td className="num">{n.chainId}</td>
                <td className="num">{n.confirmations}</td>
                <td className="small">{new URL(n.rpcUrl).host}</td>
                <td className="small">{n.explorerTxUrl ? new URL(n.explorerTxUrl).host : '—'}</td>
                <td className="small">{logo ? `${logo}.svg` : `Text: ${networkMark(n.family)?.text ?? n.family.slice(0, 3).toUpperCase()}`}</td>
                <td>{r ? <StatusPill tone={r.answered === n.chainId ? 'success' : 'error'}>{r.answered === null ? 'No answer' : r.answered === n.chainId ? 'Chain ID confirmed' : `Answered ${r.answered}`}</StatusPill> : <span className="small">—</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </Card>
      <Card title="Token contracts">
        <table className="tbl">
          <thead><tr><th>Token</th><th>Network</th><th>Contract</th><th>Decimals</th><th>Logo</th><th>On chain</th></tr></thead>
          <tbody>{MAINNET_CONFIG.tokens.map((t) => {
            const n = MAINNET_CONFIG.networks.find((x) => x.key === t.network)!;
            const r = result(n.chainId, t.contract);
            const explorer = n.explorerTxUrl ? n.explorerTxUrl.replace(/\/tx\/$/, `/token/${t.contract}`) : null;
            const logo = coinCode(t.symbol);
            return (
              <tr key={`${n.chainId}:${t.contract}`}>
                <td><strong>{t.symbol}</strong></td>
                <td>{n.name} <span className="small">({n.chainId})</span></td>
                <td className="small"><code>{checksumAddress(t.contract)}</code>{explorer ? <> · <a href={explorer} target="_blank" rel="noopener noreferrer">Explorer</a></> : null}</td>
                <td className="num">{t.decimals}</td>
                <td className="small">{logo ? `${logo}.svg` : `Text: ${assetMark(t.symbol)?.text ?? t.symbol}`}</td>
                <td>{r ? <><StatusPill tone={r.ok ? 'success' : 'error'}>{r.ok ? 'Confirmed' : 'Mismatch'}</StatusPill><div className="small">{r.t.onChainSymbol ?? '?'} · {r.t.decimals ?? '?'} decimals</div></> : <span className="small">Not checked</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
        <p className="small">Tether renamed USDT on Polygon (USDT0) and Arbitrum (USD₮0) in place: same contract, so both names count as USDT.</p>
      </Card>
      <Card title="Coin logos on the customer site">
        <p className="small">Which coin, network and market gets a logo is set in one list: see <a href="/asset-marks">Asset marks</a>. Logo files are from a CC0 community icon set, not each project&apos;s own brand kit.</p>
        <p className="small">{coins.length - missing.length} of {coins.length} crypto symbols have a logo.{missing.length ? ` No logo (a letter badge shows): ${missing.map((c) => `${c.symbol}${c.enabled ? '' : ' (off)'}`).join(', ')}.` : ''}</p>
        <table className="tbl">
          <thead><tr><th>Symbol</th><th>Name</th><th>Coin</th><th>Logo file</th><th>Shown</th></tr></thead>
          <tbody>{coins.map((c) => (
            <tr key={c.symbol}><td className="num">{c.symbol}</td><td>{c.name}</td><td>{c.base}</td><td className="small">{c.logo ? `${c.logo}.svg` : `Text: ${assetMark(c.base)?.text ?? c.base.slice(0, 3)}`}</td><td className="small">{c.enabled ? 'Yes' : 'No'}</td></tr>
          ))}</tbody>
        </table>
      </Card>
    </>
  );
}

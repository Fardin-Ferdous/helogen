import type { Metadata } from 'next';
import { Card, StatusPill, ASSET_MARKS, ICON_SET, type MarkStatus, type MarkCategory } from '@helogen/ui';
import { MAINNET_CONFIG } from '@helogen/money';
import { requireStaff } from '@/lib/session';

export const metadata: Metadata = { title: 'Asset marks' };

const STATUS: Record<MarkStatus, { tone: 'success' | 'info' | 'pending'; label: string }> = {
  logo: { tone: 'success', label: 'Logo (icon set)' },
  text: { tone: 'info', label: 'Text on purpose' },
  'text-pending': { tone: 'pending', label: 'Text until official file' },
};
const GROUPS: { cat: MarkCategory; title: string }[] = [
  { cat: 'crypto', title: 'Coins' }, { cat: 'stablecoin', title: 'Stablecoins' }, { cat: 'network', title: 'Networks' },
  { cat: 'currency', title: 'Currencies' }, { cat: 'commodity', title: 'Commodities' }, { cat: 'stock', title: 'Stocks' },
];
// Which networks carry which stablecoin contracts (the contracts themselves are on the Crypto assets page).
const NET_KEY: Record<string, string> = { Ethereum: 'ETHEREUM', BNB: 'BNB CHAIN', Polygon: 'POLYGON', Arbitrum: 'ARBITRUM', Base: 'BASE', Optimism: 'OPTIMISM' };

// Asset marks (owner's branding brief, 2026-12-12): the one list that decides how every coin, network, currency,
// commodity and stock is shown on the customer site. Read-only on purpose: a mark changes only in code, with its
// source, so nobody can put a look-alike or unlicensed logo on the site from the browser.
export default async function AssetMarks() {
  await requireStaff('design.edit');
  const count = (s: MarkStatus) => ASSET_MARKS.filter((m) => m.status === s).length;
  const chains = (key: string) => MAINNET_CONFIG.networks.filter((n) => NET_KEY[n.family] === key);
  const tokensOn = (sym: string) => MAINNET_CONFIG.tokens.filter((t) => t.symbol === sym)
    .map((t) => MAINNET_CONFIG.networks.find((n) => n.key === t.network)).filter((n) => n !== undefined);

  return (
    <>
      <h1>Asset marks</h1>
      <p className="small">How every coin, network, currency, commodity and stock is shown on the customer site. A picture is used only when the file shows that same asset. Everything else shows clean text, such as €, Au or AAPL.</p>
      <Card title="Summary">
        <p className="small">{ASSET_MARKS.length} marks: {count('logo')} logos, {count('text')} text on purpose, {count('text-pending')} text until an official file is added.</p>
        <p className="small">Logo files come from {ICON_SET}. They match each asset&apos;s public logo, but none is the issuer&apos;s own file yet. To use an official file, get it from the issuer&apos;s brand page with its terms, and send both to the developer.</p>
        <p className="small">Never used: a gold token logo for gold, the Ether logo for other networks, generic or made-up logos. Company logos need the company&apos;s brand terms.</p>
      </Card>
      {GROUPS.map((g) => {
        const rows = ASSET_MARKS.filter((m) => m.category === g.cat);
        return rows.length ? (
          <Card key={g.cat} title={g.title}>
            <table className="tbl">
              <thead><tr><th>Code</th><th>Name</th><th>Shown as</th><th>Status</th><th>Source</th><th>Checked</th></tr></thead>
              <tbody>{rows.map((m) => {
                const net = g.cat === 'network' ? chains(m.key) : [];
                const on = g.cat === 'stablecoin' ? tokensOn(m.key) : [];
                return (
                  <tr key={m.key}>
                    <td><strong>{m.key}</strong>{m.aliases?.length ? <div className="small">Also: {m.aliases.join(', ')}</div> : null}</td>
                    <td>{m.name}
                      {net.length ? <div className="small">Chain ID {net.map((n) => n.chainId).join(', ')}</div> : null}
                      {on.length ? <div className="small">Contracts on {on.map((n) => `${n.name} (${n.chainId})`).join(', ')}</div> : null}
                    </td>
                    <td className="small">{m.logo ? `${m.logo}.svg` : <>Text: <strong>{m.text}</strong></>}</td>
                    <td><StatusPill tone={STATUS[m.status].tone}>{STATUS[m.status].label}</StatusPill></td>
                    <td className="small">{m.source}{m.note ? <div>{m.note}</div> : null}</td>
                    <td className="small num"><time dateTime={m.checked}>{m.checked.replace(/-/g, '\u2011')}</time></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </Card>
        ) : null;
      })}
    </>
  );
}

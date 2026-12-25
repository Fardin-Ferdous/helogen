import type { Metadata } from 'next';
import { AppShell, Sidebar, TopBar, Card, Banner, Button, TextField, SelectField, StatusPill, CLIENT_NAV, type NavGroup } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { siteConfig } from '@/lib/site-config';
import { PreviewListener } from './listener';

export const metadata: Metadata = { title: 'Design preview' };

// Design Studio preview (shown inside the Studio in an iframe at desktop, tablet and phone width). It is a sample
// page built from the same shared components and CSS as both sites, so every design setting shows here exactly as it
// will on the site. The numbers below are clearly marked sample figures; nothing here reads or changes real data.
const STAFF_SAMPLE: NavGroup[] = [
  { id: 'overview', label: 'Overview', icon: 'overview', items: [{ id: 'o', label: 'Overview', href: '#' }, { id: 'a', label: 'Approvals', href: '#' }] },
  { id: 'money', label: 'Money', icon: 'payments', items: [{ id: 'd', label: 'Deposits', href: '#' }, { id: 'w', label: 'Withdrawals', href: '#' }] },
  { id: 'system', label: 'System', icon: 'system', items: [{ id: 's', label: 'Design Studio', href: '#' }] },
];
const ROWS = [['EURUSD', 'Buy', '0.50', '+12.40'], ['XAUUSD', 'Sell', '0.10', '-3.25'], ['BTCUSD', 'Buy', '0.02', '+48.10']] as const;

export default async function DesignPreview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('design.edit');
  const scope = (await searchParams).scope === 'admin' ? 'admin' : 'client';
  const nav = scope === 'admin' ? STAFF_SAMPLE : [...CLIENT_NAV];
  // The look the real site wears: the staff panel is always slate (owner, 2026-12-15); the trader site is slate unless
  // the Trader section turned "Slate and green look" off (its shipped default is on).
  const trader = scope === 'client' ? await (await siteConfig())?.editorState('trader', 'client').catch(() => null) : null;
  const slate = scope === 'admin' || trader?.published.features['dashboard.slate_look'] !== false;
  return (
    <>
      <PreviewListener />
      <AppShell
        look={slate ? 'slate' : undefined}
        sidebar={<Sidebar groups={nav} active={scope === 'admin' ? 's' : 'accounts'} homeHref="#" />}
        topbar={<TopBar crumb="Preview" userName="sample@example.com" userId="SAMPLE" helpHref={null} showLocale={false} totalMinor={scope === 'client' ? 1234567n : undefined} currency="USD" />}
      >
        <div className="page">
          <header className="page__head">
            <h1>{scope === 'admin' ? 'Staff panel preview' : 'Trader area preview'}</h1>
            <p>Sample page with sample figures. It shows how the settings look before you publish.</p>
          </header>
          <Banner tone="info" title="Announcement">Markets close early on Friday.</Banner>
          <div className="grid-2">
            <Card title="Buttons and labels">
              <div className="row">
                <Button variant="primary">Open account</Button>
                <Button variant="secondary">Deposit funds</Button>
                <Button variant="ghost">Cancel</Button>
              </div>
              <div className="row" style={{ marginBlockStart: 12 }}>
                <StatusPill tone="success">Approved</StatusPill>
                <StatusPill tone="pending">In review</StatusPill>
                <StatusPill tone="error">Rejected</StatusPill>
                <StatusPill tone="info">New</StatusPill>
              </div>
            </Card>
            <Card title="Form fields">
              <div className="stack">
                <TextField label="Amount (sample)" defaultValue="250.00" readOnly />
                <SelectField label="Account (sample)" options={[{ value: 'a', label: 'Standard 1001' }]} />
              </div>
            </Card>
          </div>
          <Card title="Open trades (sample)">
            <div className="h-table-wrap">
              <table className="h-table">
                <thead><tr><th>Symbol</th><th>Side</th><th className="h-end">Lots</th><th className="h-end">Result</th></tr></thead>
                <tbody>{ROWS.map(([sym, side, lots, pl]) => (
                  <tr key={sym}><td>{sym}</td><td>{side}</td><td className="h-end h-num">{lots}</td>
                    <td className="h-end h-num" style={{ color: pl.startsWith('-') ? 'var(--sell)' : 'var(--buy)' }}>{pl}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </Card>
        </div>
      </AppShell>
    </>
  );
}

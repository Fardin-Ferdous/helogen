// Every Helogen component in every state, used for browser accessibility tests and screenshots.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  UIProvider, AppShell, Button, IconButton, Card, StatusPill, Money, Price, Banner, TextField, SelectField,
  Tabs, StateView, DataTable, Sidebar, TopBar, type Theme, type Locale, type ViewState,
} from '../src/index.ts';

type Row = { id: string; date: string; type: string; method: string; amount: number; status: 'success' | 'pending' | 'error' };
const ROWS: Row[] = [
  { id: 'DP-7731', date: '05 Dec 10:22', type: 'Deposit', method: 'USDT TRC20', amount: 100000, status: 'success' },
  { id: 'WD-7722', date: '04 Dec 16:40', type: 'Withdrawal', method: 'Skrill', amount: -30000, status: 'pending' },
  { id: 'WD-7688', date: '29 Nov 14:11', type: 'Withdrawal', method: 'Neteller', amount: -15000, status: 'error' },
];
const STATES: ViewState[] = ['loading', 'empty', 'partial', 'error', 'offline', 'success'];

function Gallery() {
  const q = new URLSearchParams(location.search);
  const [theme, setTheme] = useState<Theme>((q.get('theme') as Theme) || 'dark');
  const [locale, setLocale] = useState<Locale>((q.get('locale') as Locale) || 'en');
  const dir = (q.get('dir') as 'ltr' | 'rtl') || undefined;

  return (
    <UIProvider theme={theme} locale={locale} dir={dir}>
      <AppShell
        sidebar={<Sidebar active="accounts" />}
        topbar={
          <TopBar
            crumb="Design system / Gallery"
            walletMinor={248050}
            unread={3}
            userName="Sadia Rahman"
            userId="48213907"
            onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            onToggleLocale={() => setLocale(locale === 'en' ? 'bn' : 'en')}
          />
        }
      >
            <h1 style={{ margin: 0, fontSize: 28 }}>Helogen components</h1>

            <Banner tone="pending" title="Finish verification — 23 days left" action={<Button>Continue</Button>}>
              After that, deposits and trading pause until you finish.
            </Banner>

            <Card title="Buttons" actions={<StatusPill tone="info">One primary per view</StatusPill>}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                <Button onClick={() => new Promise((r) => setTimeout(r, 800))}>Deposit</Button>
                <Button variant="secondary">Withdraw</Button>
                <Button variant="ghost">Details</Button>
                <Button variant="danger">Cancel request</Button>
                <Button loading>Confirm withdrawal</Button>
                <Button disabled>Transfer</Button>
                <IconButton label="More actions" icon="⋯" />
              </div>
            </Card>

            <Card title="Money and prices">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'baseline' }}>
                <Money minor={1248620n} currency="USD" size="xl" />
                <Money minor={14260} currency="USD" pnl size="lg" />
                <Money minor={-420} currency="USD" pnl />
                <Money minor={150000} currency="BDT" />
                <Price value="1.08502" />
                <Price value="2410.0" fraction={2} stale />
              </div>
            </Card>

            <Card title="Status">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <StatusPill tone="success">Done</StatusPill>
                <StatusPill tone="pending">Pending</StatusPill>
                <StatusPill tone="error">Rejected</StatusPill>
                <StatusPill tone="info">In review</StatusPill>
                <StatusPill tone="neutral">Cancelled</StatusPill>
              </div>
            </Card>

            <Card title="Forms">
              <form style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }} onSubmit={(e) => e.preventDefault()}>
                <TextField label="Email" type="email" autoComplete="email" defaultValue="sadia.r@example.com" required />
                <TextField label="Amount (USD)" inputMode="decimal" numeric defaultValue="3,000.00" error="This account has no free margin. Close a trade or pick another account." />
                <TextField label="Account nickname" hint="Only you see this" />
                <SelectField label="Platform" options={[{ value: 'mt5', label: 'MetaTrader 5' }]} />
              </form>
            </Card>

            <Card title="Tabs">
              <Tabs
                label="Account list"
                items={[
                  { id: 'real', label: 'Real · 3', content: <p style={{ margin: 0 }}>Real accounts</p> },
                  { id: 'demo', label: 'Demo · 2', content: <p style={{ margin: 0 }}>Demo accounts</p> },
                  { id: 'arch', label: 'Archived · 1', content: <p style={{ margin: 0 }}>Archived accounts</p> },
                ]}
              />
            </Card>

            <Card title="Table">
              <DataTable<Row>
                caption="Recent transactions"
                rows={ROWS}
                rowKey={(r) => r.id}
                columns={[
                  { key: 'date', header: 'Date', cell: (r) => <span className="h-num">{r.date}</span> },
                  { key: 'type', header: 'Type', cell: (r) => r.type },
                  { key: 'method', header: 'Method', cell: (r) => r.method },
                  { key: 'amount', header: 'Amount', align: 'end', cell: (r) => <Money minor={r.amount} currency="USD" /> },
                  { key: 'status', header: 'Status', cell: (r) => <StatusPill tone={r.status}>{r.status === 'success' ? 'Done' : r.status === 'pending' ? 'Pending' : 'Rejected'}</StatusPill> },
                ]}
              />
            </Card>

            <section aria-label="Six states" style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}>
              {STATES.map((s) => (
                <Card key={s} title={`State: ${s}`} headingLevel={3}>
                  <StateView state={s} onRetry={() => {}}>
                    <p style={{ margin: 0 }}>Content is here.</p>
                  </StateView>
                </Card>
              ))}
            </section>

            <Card title="Promo" hero>
              <p style={{ margin: 0 }}>Earn when friends you invite start trading.</p>
            </Card>
      </AppShell>
    </UIProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Gallery />);

import { test } from 'node:test';
import type { ReactElement } from 'react';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  UIProvider, AppShell, Button, IconButton, Card, StatusPill, Money, Price, Banner,
  TextField, SelectField, Tabs, StateView, DataTable, Sidebar, TopBar, CLIENT_NAV, en,
} from '../src/index.ts';

const r = (el: ReactElement, locale: 'en' | 'bn' = 'en') =>
  renderToStaticMarkup(<UIProvider locale={locale}>{el}</UIProvider>);

test('provider sets theme, dir and lang', () => {
  const h = renderToStaticMarkup(<UIProvider theme="light" locale="bn" dir="rtl"><p>x</p></UIProvider>);
  assert.match(h, /data-theme="light"/);
  assert.match(h, /dir="rtl"/);
  assert.match(h, /lang="bn"/);
});

test('button: type=button by default, busy state is announced', () => {
  assert.match(r(<Button>Deposit</Button>), /<button type="button" class="h-btn h-btn--primary h-btn--md"/);
  const busy = r(<Button loading>Deposit</Button>);
  assert.match(busy, /aria-busy="true"/);
  assert.match(busy, /disabled=""/);
  assert.match(busy, /Working…/);
});

test('icon button requires a label', () => {
  assert.throws(() => r(<IconButton label="" icon="x" />), /needs a label/);
  const h = r(<IconButton label="Notifications, 3 unread" icon="x" badge={3} />);
  assert.match(h, /aria-label="Notifications, 3 unread"/);
  assert.match(r(<IconButton label="n" icon="x" badge={250} />), /99\+/);
});

test('status pill carries a symbol, not colour alone', () => {
  for (const tone of ['success', 'pending', 'error', 'info', 'neutral'] as const) {
    assert.match(r(<StatusPill tone={tone}>x</StatusPill>), /class="h-pill__icon" aria-hidden="true">.+<\/span>/);
  }
});

test('money: P/L shows sign, arrow and screen-reader word', () => {
  const up = r(<Money minor={8420} currency="USD" pnl />);
  assert.match(up, /h-money--up/);
  assert.match(up, /▲/);
  assert.match(up, /<span class="h-sr">up <\/span>\+\$84\.20/);
  const down = r(<Money minor={-420} currency="USD" pnl />);
  assert.match(down, /h-money--down/);
  assert.match(down, /−\$4\.20/);
  const bal = r(<Money minor={1248620n} currency="USD" />);
  assert.doesNotMatch(bal, /h-money--up|▲/);
  assert.match(r(<Money minor={8420} currency="USD" pnl />, 'bn'), /বেড়েছে/);
});

test('price: decimal string only, stale warning is spoken', () => {
  assert.match(r(<Price value="1.085" />), /1\.08500/);
  assert.throws(() => r(<Price value="1e5" />));
  assert.match(r(<Price value="1.08502" stale />), /Price may be out of date/);
});

test('banner roles', () => {
  assert.match(r(<Banner tone="error" title="x" />), /role="alert"/);
  assert.match(r(<Banner tone="pending" title="x" />), /role="status"/);
});

test('card heading level', () => {
  assert.match(r(<Card title="Trade on">x</Card>), /<h2 class="h-card__title">Trade on<\/h2>/);
  assert.match(r(<Card title="x" headingLevel={3}>y</Card>), /<h3/);
});

test('text field: label linked, error described and invalid', () => {
  const h = r(<TextField label="Amount (USD)" error="Too much. Try less." numeric required />);
  const id = /<input[^>]*\sid="([^"]+)"/.exec(h)![1]!;
  assert.match(h, new RegExp(`<label class="h-field__label" for="${id}">`));
  assert.match(h, /aria-invalid="true"/);
  assert.match(h, new RegExp(`aria-describedby="${id}-error"`));
  assert.match(h, /role="alert"/);
  const hint = r(<TextField label="Name" hint="As on your ID" />);
  assert.match(hint, /aria-describedby="[^"]+-hint"/);
  assert.doesNotMatch(hint, /aria-invalid/);
});

test('select field renders options', () => {
  const h = r(<SelectField label="Platform" options={[{ value: 'helogen', label: 'Helogen Terminal' }, { value: 'mt5', label: 'MetaTrader 5' }]} />);
  assert.equal((h.match(/<option/g) ?? []).length, 2);
});

test('tabs: ARIA wiring and single tab stop', () => {
  const h = r(<Tabs label="Account list" items={[{ id: 'real', label: 'Real', content: 'R' }, { id: 'demo', label: 'Demo', content: 'D' }]} />);
  assert.match(h, /role="tablist" aria-label="Account list"/);
  assert.equal((h.match(/role="tab"/g) ?? []).length, 2);
  assert.equal((h.match(/tabindex="0"/g) ?? []).length, 2, 'one tab + the panel');
  assert.equal((h.match(/tabindex="-1"/g) ?? []).length, 1);
  assert.match(h, /aria-selected="true"[^>]*>Real/);
  assert.match(h, /role="tabpanel"/);
});

test('state view: all six states', () => {
  assert.match(r(<StateView state="loading" />), /aria-busy="true"/);
  assert.match(r(<StateView state="empty" />), new RegExp(en['state.empty.title']));
  assert.match(r(<StateView state="error" onRetry={() => {}} />), /role="alert"[\s\S]*Try again/);
  assert.match(r(<StateView state="offline" />), /You are offline/);
  assert.match(r(<StateView state="partial"><b>data</b></StateView>), /Some data is missing[\s\S]*<b>data<\/b>/);
  assert.match(r(<StateView state="success"><b>ok</b></StateView>), /<b>ok<\/b>/);
  assert.equal((r(<StateView state="loading" skeletonRows={999} />).match(/h-skeleton/g) ?? []).length, 12, 'capped');
});

test('data table: empty rows become the empty state; caption and scroll region', () => {
  const cols = [{ key: 'a', header: 'A', cell: (x: { a: string }) => x.a }];
  assert.match(r(<DataTable caption="T" columns={cols} rows={[]} rowKey={(x) => x.a} />), /Nothing here yet/);
  const h = r(<DataTable caption="Transactions" columns={cols} rows={[{ a: '1' }]} rowKey={(x) => x.a} />);
  assert.match(h, /<caption class="h-sr">Transactions<\/caption>/);
  assert.match(h, /role="region"[^>]*tabindex="0"|tabindex="0"[^>]*role="region"/);
  assert.match(h, /<th scope="col"/);
});

test('table cells escape untrusted text (no HTML injection)', () => {
  const cols = [{ key: 'a', header: 'A', cell: (x: { a: string }) => x.a }];
  const h = r(<DataTable caption="T" columns={cols} rows={[{ a: '<img src=x onerror=alert(1)>' }]} rowKey={() => 'k'} />);
  assert.doesNotMatch(h, /<img src=x/);
  assert.match(h, /&lt;img/);
});

test('sidebar: grouped sections, current page marked, its group open, others folded', () => {
  const h = r(<Sidebar active="deposit" promo={{ labelKey: 'nav.refer', href: '/referral' }} />);
  const count = CLIENT_NAV.reduce((n, g) => n + (g.href ? 0 : g.items.length), 0);
  assert.equal(count, 17, 'MetaMask wallet added under Funding wallet (owner 2026-12-13)');
  assert.equal((h.match(/<a href="[^"]+" class="h-nav-item/g) ?? []).length, 17);
  // Helogen Terminal sits right after Order history and opens in its own tab.
  assert.match(h, /href="\/orders"[\s\S]*?href="\/terminal" class="h-nav-item" target="_blank" rel="noopener noreferrer"/);
  assert.match(h, /href="\/markets" class="h-nav-item"/);
  assert.equal((h.match(/aria-current="page"/g) ?? []).length, 1);
  assert.match(h, /href="\/deposit" class="h-nav-item h-nav-item--on" aria-current="page"/);
  // Payments group is open, Trading is folded (hidden list), Support hub is a direct link
  assert.match(h, /aria-expanded="true"[^>]*>.*?Payments &amp; wallet/);
  assert.equal((h.match(/aria-expanded="true"/g) ?? []).length, 1);
  assert.match(h, /<a href="\/support" class="h-nav-head"/);
  assert.match(h, /class="h-promo" href="\/referral"/);
  assert.match(h, /aria-label="Collapse menu"/);
  assert.match(h, /<span class="h-brand__name">Helogen<\/span>/);
  // The menu toggle sits in the top row next to the logo, before the menu links.
  assert.match(h, /class="h-sidebar__top"><a class="h-brand"[^]*?class="h-rail-btn"[^]*?<\/div><ul class="h-nav-groups"/);
  assert.match(r(<Sidebar active="x" />, 'bn'), /জমা/);
});

test('sidebar: the logo slot shows a given mark, or the still logo by default', () => {
  assert.match(r(<Sidebar active="x" />), /<a class="h-brand"[^>]*><span class="h-brand__mark" aria-hidden="true"><\/span>/);
  const h = r(<Sidebar active="x" mark={<span className="crest-test" />} />);
  assert.match(h, /<a class="h-brand"[^>]*><span class="crest-test"><\/span>/);
  assert.doesNotMatch(h, /h-brand__mark/);
});

test('sidebar: external items open safely in a new tab', () => {
  const groups = [{ id: 'g', labelKey: 'nav.trading' as const, icon: 'trading' as const, items: [{ id: 'x', labelKey: 'nav.accounts' as const, href: 'https://example.test/', external: true }] }];
  const h = r(<Sidebar active="x" groups={groups} />);
  assert.match(h, /target="_blank" rel="noopener noreferrer"/);
});

test('top bar: total formatted, controls labelled, menus closed by default', () => {
  const h = r(<TopBar crumb="Money / Deposit" totalMinor={248050} unread={3} userName="Sadia Rahman" userId="48213907"
    apps={[{ labelKey: 'nav.deposit', href: '/deposit' }]} profileLinks={[{ labelKey: 'nav.security', href: '/security' }]} />);
  assert.match(h, /\$2,480\.50/);
  assert.match(h, /Total balance/);
  assert.match(h, /aria-label="Notifications, 3 unread"/);
  assert.match(h, /aria-label="Language: English"/);
  assert.match(h, /aria-label="Help"/);
  assert.match(h, /aria-label="Apps and services" aria-expanded="false"/);
  assert.match(h, /aria-label="Profile menu" aria-expanded="false"/);
  assert.equal((h.match(/class="h-menu__panel"[^>]*hidden=""/g) ?? []).length, 2);
  assert.match(h, />SR</);
});

test('top bar: quick links across the top, current page marked, labels escaped', () => {
  const h = r(<TopBar crumb="Markets" totalMinor={0} userName="A" userId="1"
    quick={[{ labelKey: 'nav.markets', href: '/markets', on: true }, { labelKey: 'nav.deposit', href: '/deposit' }]} />);
  assert.match(h, /<nav class="h-topbar__quick" aria-label="Quick links">/);
  assert.match(h, /href="\/markets" class="h-quick h-quick--on" aria-current="page">Markets</);
  assert.match(h, /href="\/deposit" class="h-quick">Deposit</);
  assert.equal((h.match(/aria-current="page"/g) ?? []).length, 1);
  assert.match(h, /data-quick="true"/);
  // Without quick links there is no extra nav landmark.
  assert.doesNotMatch(r(<TopBar crumb="x" totalMinor={0} userName="A" userId="1" />), /h-topbar__quick/);
});

test('top bar: user name is escaped (no HTML injection)', () => {
  const h = r(<TopBar crumb="x" totalMinor={0} userName={'<img src=x onerror=alert(1)>'} userId="1" />);
  assert.doesNotMatch(h, /<img src=x/);
});

test('app shell: skip link, menu button wired to the nav, main landmark', () => {
  const h = r(<AppShell sidebar={<nav>n</nav>} topbar={<header>t</header>}><p>c</p></AppShell>);
  assert.match(h, /<a class="h-skip" href="#main">Skip to content<\/a>/);
  assert.match(h, /aria-expanded="false" aria-controls="h-app-nav"/);
  assert.match(h, /id="h-app-nav"/);
  assert.match(h, /<main class="h-app__content" id="main" tabindex="-1">/);
});

test('sidebar: plain labels and brand name (staff portals), escaped', () => {
  const groups = [{ id: 'money', label: 'Money', icon: 'payments' as const, items: [{ id: '/deposits', label: 'Deposits', href: '/deposits' }, { id: '/x', label: '<b>x</b>', href: '/x' }] }];
  const h = r(<Sidebar active="/deposits" groups={groups} homeHref="/" brandName="Helogen Finance" />);
  assert.match(h, /<span class="h-brand__name">Helogen Finance<\/span>/);
  assert.match(h, /href="\/deposits" class="h-nav-item h-nav-item--on" aria-current="page"><span class="h-nav-item__label">Deposits</);
  assert.match(h, /h-nav-head__label">Money</);
  assert.doesNotMatch(h, /<b>x<\/b>/);
  assert.match(h, /<a class="h-brand" href="\/">/);
});

test('top bar: staff mode hides balance, language and help; shows the role line', () => {
  const h = r(<TopBar crumb="Deposits" userName="Rana Ahmed" userId="" userMeta="finance" helpHref={null} showLocale={false} />);
  assert.doesNotMatch(h, /h-topbar__wallet/);
  assert.doesNotMatch(h, /Total balance/);
  assert.doesNotMatch(h, /aria-label="Language/);
  assert.doesNotMatch(h, /aria-label="Help"/);
  assert.match(h, /class="h-user__id h-num">finance</);
  assert.match(h, /aria-label="Profile menu"/);
  // The client defaults are unchanged.
  const c = r(<TopBar crumb="x" totalMinor={0} userName="A" userId="42" />);
  assert.match(c, /ID 42/);
  assert.match(c, /Total balance/);
});

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t, StateView, Card, formatMoney } from '@helogen/ui';
import { moneyAccounts, requireMoneyActor } from '@/lib/money';
import { currentLocale } from '@/lib/session';
import { accounts, requireActorSession } from '@/lib/accounts';
import { kyc } from '@/lib/kyc';
import { lookFlags } from '@/lib/look';
import { controls } from '@/lib/controls';
import { realTradingOn } from '@/lib/trading';
import { avatarMeta } from '@/lib/avatar';
import { siteBanners } from '@/lib/site-config';
import { HelogenTrade } from './trade';
import './terminal.css';

export const metadata: Metadata = { title: 'Helogen Terminal' };

// Helogen web terminal (Phase 10 step 6). Opens in its own tab, outside the personal-area menu (like the reference).
// The page checks the session and the account here; every API call checks them again.
export default async function TerminalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, actor } = await requireActorSession();
  if (!lookFlags().isOn('accounts.trade')) notFound();
  const { id } = await params;
  // ?symbol= from a market clicked elsewhere in the dashboard: only a plain symbol name; the terminal opens it only if offered.
  const asked = (await searchParams).symbol;
  const startSymbol = typeof asked === 'string' && /^[A-Z0-9]{3,12}$/.test(asked) ? asked : null;
  // Someone else's account, an archived one and a missing one all look the same: 404.
  const svc = await accounts();
  const a = await svc.get(actor, id);
  if (!a || a.status !== 'active') notFound();
  const locale = await currentLocale();
  const web = controls().flags.isOn('trading.web', { subjectId: actor.user.id });
  // Real accounts need the approved NID first; the page says so instead of opening.
  const k = a.kind === 'real' ? await kyc() : null;
  const locked = a.kind === 'real' && (k ? (await k.kyc.allowance(actor.user.id)).tradingPaused : true);
  const realOff = a.kind === 'real' && !realTradingOn(actor.user.id);
  const facts = (
    <div className="stack">
      <dl className="acct-facts acct-facts--small">
        <div><dt>{t(locale, 'ord.account')}</dt><dd className="num">{a.number}</dd></div>
        <div><dt>{t(locale, 'acc.server')}</dt><dd>{a.server}</dd></div>
        <div><dt>{t(locale, 'acc.platform')}</dt><dd>{a.platform.toUpperCase()}</dd></div>
      </dl>
      <p className="small">{t(locale, 'tc.loginPw')}</p>
    </div>
  );
  // The full-screen Helogen Trade terminal when this account can trade; otherwise a plain page that says why.
  if (!locked && web && !realOff) {
    const look = lookFlags();
    // Terminal features switched in the staff panel (Trader section → Terminal). Presentation only.
    const features = {
      alerts: look.isOn('terminal.alerts'), calendar: look.isOn('terminal.calendar'), replay: look.isOn('terminal.replay'),
      screenshot: look.isOn('terminal.screenshot'), share: look.isOn('terminal.share'), layouts: look.isOn('terminal.layouts'), multiChart: look.isOn('terminal.multi_chart'), lightTheme: look.isOn('terminal.light_theme'), sessions: look.isOn('terminal.sessions'),
      compare: look.isOn('terminal.compare'), scripts: look.isOn('terminal.scripts'), signals: look.isOn('terminal.signals'),
      quickTrade: look.isOn('terminal.quick_trade'), drawings: look.isOn('terminal.drawings'), indicators: look.isOn('terminal.indicators'), topUp: look.isOn('terminal.top_up'),
    };
    const mine = (await svc.list(actor)).filter((x) => x.status === 'active');
    const demo = a.kind === 'demo' ? a : mine.find((x) => x.kind === 'demo');
    // Top Up (real accounts): the customer's own wallet in the same currency, with its balance. The transfer itself is
    // the Transfer page's server action, which checks owner, amount, currency and balance again.
    // Both ends are ledger accounts (the wallet, and this trading account's own ledger account).
    let topUp: { walletId: string; toId: string; walletBalance: string; currency: string } | null = null;
    if (a.kind === 'real' && features.topUp) {
      const { moneyActor } = await requireMoneyActor();
      const list = await moneyAccounts(moneyActor, actor).catch(() => null);
      const w = list?.find((x) => x.kind === 'wallet' && x.currency === a.currency);
      const to = list?.find((x) => x.kind !== 'wallet' && x.tradingAccountId === a.id);
      if (w && to) topUp = { walletId: w.id, toId: to.id, walletBalance: formatMoney(w.balanceMinor, w.currency, { locale, symbol: false }), currency: w.currency };
    }
    const [notices, photo] = await Promise.all([siteBanners().catch(() => []), look.isOn('profile.photo') ? avatarMeta(actor.user.id).catch(() => null) : null]);
    return (
      <HelogenTrade accountId={a.id} pendingOn={controls().flags.isOn('trading.pending', { subjectId: actor.user.id })} startSymbol={startSymbol} features={features}
        notices={notices.map(({ id, tone, text, href }) => ({ id, tone, text: (locale === 'bn' ? text.bn : undefined) ?? text.en, href: href ?? null }))} email={user.email}
        avatarSrc={photo ? `/api/avatar?v=${photo.version}` : null}
        topUp={topUp} demoHref={demo ? `/accounts/${encodeURIComponent(demo.id)}#demo-balance` : null}
        accounts={mine.map((x) => ({ id: x.id, number: x.number, kind: x.kind, currency: x.currency, type: x.nickname || x.type.name, balance: formatMoney(x.balanceMinor, x.currency, { locale, symbol: false }) }))} />
    );
  }
  return (
    // Same dark slate and green as the trader dashboard while its slate look is on (owner, 2026-12-15).
    <main className={lookFlags().isOn('dashboard.slate_look') ? 'page term slate-page' : 'page term'} id="main">
      <header className="page__head">
        <a className="link small" href="/accounts">← {t(locale, 'term.back')}</a>
        <h1>{t(locale, 'term.title')} <span className="num small">#{a.number}</span></h1>
      </header>
      {locked ? (
        <StateView state="empty" title={t(locale, 'tc.locked')} message={t(locale, 'tc.lockedText')}
          action={<a className="h-btn h-btn--primary h-btn--md" href="/verification">{t(locale, 'tc.complete')}</a>} />
      ) : !web ? (
        <StateView state="empty" title={t(locale, 'term.soon')} message={t(locale, 'term.soonText')} action={facts} />
      ) : (
        <Card><StateView state="empty" title={t(locale, 'term.realOff')} message={t(locale, 'term.realOffText')} action={facts} /></Card>
      )}
    </main>
  );
}

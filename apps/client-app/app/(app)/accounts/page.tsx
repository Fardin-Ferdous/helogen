import type { Metadata } from 'next';
import { t, Banner, Money, StateView, StatusPill, MenuButton, formatDateTime } from '@helogen/ui';
import type { Investment } from '@helogen/social';
import { parseBoardQuery, boardFor, defaultTab, sortAccounts, BOARD_SORTS, type AccountView, type BoardTab, type BoardSort } from '@helogen/accounts';
import { currentLocale, currentTerminal } from '@/lib/session';
import { identity } from '@/lib/identity';
import { kyc } from '@/lib/kyc';
import { lookFlags, realOnly } from '@/lib/look';
import { heroName, nameFromEmail } from '@/lib/hero-name';
import { accounts, requireActorSession } from '@/lib/accounts';
import { social } from '@/lib/social';
import { avatarMeta } from '@/lib/avatar';
import { TradeButton, RestoreButton, type TerminalPref } from './board';
import { SpaceHero } from './space';
import { BoardList, type Tab } from './board-list';
import { ProfilePhoto } from './profile-photo';
import './accounts.css';

export const metadata: Metadata = { title: 'My accounts' };

type Locale = 'en' | 'bn';
const PLATFORM: Record<string, string> = { helogen: 'Helogen', mt5: 'MT5' };

const I = {
  plus: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
  deposit: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 8v8M8.5 12.5 12 16l3.5-3.5" /></svg>,
  withdraw: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M9 15l6-6M10 9h5v5" /></svg>,
  transfer: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8h13l-3-3M19 16H6l3 3" /></svg>,
  more: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><circle cx="12" cy="5.5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.5" r="1.6" /></svg>,
  sort: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h10M4 12h7M4 17h4M17 6v12M14 15l3 3 3-3" /></svg>,
  list: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></svg>,
  grid: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></svg>,
  chevron: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>,
};

function Facts({ a, locale }: { a: AccountView; locale: Locale }) {
  return (
    <dl className="acct-facts acct-facts--small">
      <div><dt>{t(locale, 'acc.type')}</dt><dd>{a.type.name}</dd></div>
      <div><dt>{t(locale, 'acc.leverage')}</dt><dd className="num">1:{a.leverage}</dd></div>
      <div><dt>{t(locale, 'acc.platform')}</dt><dd>{PLATFORM[a.platform] ?? a.platform.toUpperCase()}</dd></div>
      <div><dt>{t(locale, 'acc.server')}</dt><dd>{a.server}</dd></div>
      <div><dt>{t(locale, 'acc.currency')}</dt><dd>{a.currency}</dd></div>
      <div><dt>{t(locale, 'acc.opened')}</dt><dd>{formatDateTime(a.createdAt, { locale })}</dd></div>
    </dl>
  );
}

function Head({ a, locale }: { a: AccountView; locale: Locale }) {
  return (
    <div className="acct__head">
      <span className="acct__tag">{PLATFORM[a.platform] ?? a.platform.toUpperCase()}</span>
      <span className="acct__tag">{a.type.name}</span>
      <h3 className="acct__name" id={`acct-${a.id}`}><span className="num"># {a.number}</span> <span>{a.nickname || a.type.name}</span></h3>
      {a.kind === 'demo' ? <span className="acct__tag acct__tag--demo">{t(locale, 'acc.badge.demo')}</span> : null}
    </div>
  );
}

function AccountRow({ a, locale, locked, pref, trade }: { a: AccountView; locale: Locale; locked: boolean; pref: TerminalPref; trade: boolean }) {
  const q = `?account=${encodeURIComponent(a.id)}`;
  const page = `/accounts/${encodeURIComponent(a.id)}`;
  return (
    <article className="acct" aria-labelledby={`acct-${a.id}`} data-reveal suppressHydrationWarning>
      <Head a={a} locale={locale} />
      <div className="acct__body">
        <div className="acct__balance"><Money minor={a.balanceMinor} currency={a.currency} size="xl" /></div>
        <div className="acct__actions">
          {trade ? <TradeButton id={a.id} number={a.number} platform={a.platform} server={a.server} locked={a.kind === 'real' && locked} pref={pref} /> : null}
          {a.kind === 'real' ? (
            <>
              <a className="h-btn h-btn--secondary h-btn--md" href={`/deposit${q}`}>{I.deposit} {t(locale, 'acc.deposit')}</a>
              <a className="h-btn h-btn--secondary h-btn--md" href={`/withdraw${q}`}>{I.withdraw} {t(locale, 'acc.withdraw')}</a>
              <a className="h-btn h-btn--secondary h-btn--md" href={`/transfer${q}`}>{I.transfer} {t(locale, 'acc.transfer')}</a>
            </>
          ) : (
            <a className="h-btn h-btn--secondary h-btn--md" href={`${page}#demo-balance`}>{I.deposit} {t(locale, 'acc.menu.demoBalance')}</a>
          )}
        </div>
      </div>
      {/* The ⋮ menu sits in the card's top corner, next to the details arrow, and opens down inside the card
          (owner, 2026-12-13: it no longer drops onto its own row or opens over the side menu). */}
      <MenuButton label={t(locale, 'acc.more', { number: a.number })} icon={I.more} className="acct__menu acct__menu--corner">
        <ul className="h-menu__list">
          <li><a href={page}>{t(locale, 'acc.menu.settings')}</a></li>
          <li><a href={`${page}#rename`}>{t(locale, 'acc.menu.rename')}</a></li>
          <li><a href={`${page}#leverage`}>{t(locale, 'acc.menu.leverage')}</a></li>
          <li><a href={`${page}#trading-password`}>{t(locale, 'acc.menu.password')}</a></li>
          {a.kind === 'demo' ? <li><a href={`${page}#demo-balance`}>{t(locale, 'acc.menu.demoBalance')}</a></li> : null}
          <li><a href={`${page}#history`}>{t(locale, 'acc.menu.statements')}</a></li>
          <li><a href={`${page}#archive`}>{t(locale, 'acc.menu.archive')}</a></li>
        </ul>
      </MenuButton>
      <details className="acct__more">
        <summary aria-label={t(locale, 'acc.details', { number: a.number })}>{I.chevron}</summary>
        <Facts a={a} locale={locale} />
        {a.kind === 'demo' ? <p className="small acct__note">{t(locale, 'acc.demoNote')}</p> : null}
      </details>
    </article>
  );
}

/** One copy-trading investment on the My copies tab: the strategy, what it is worth now (or what came back), result. */
function CopyRow({ i, locale }: { i: Investment; locale: Locale }) {
  const now = i.status === 'active' ? i.equityMinor : i.returnedMinor ?? 0n;
  return (
    <article className="acct" aria-labelledby={`copy-${i.id}`}>
      <div className="acct__head">
        <span className="acct__tag">{t(locale, 'acc.tab.copies')}</span>
        <h3 className="acct__name" id={`copy-${i.id}`}><span>{i.strategyName}</span></h3>
        <StatusPill tone={i.status === 'active' ? 'success' : 'neutral'}>{t(locale, i.status === 'active' ? 'soc.active' : `soc.closed.${i.closeReason ?? 'investor'}` as never)}</StatusPill>
      </div>
      <div className="acct__body">
        <div className="acct__balance"><Money minor={now} currency={i.currency} size="xl" /></div>
        <div className="acct__actions">
          <a className="h-btn h-btn--primary h-btn--md acct__trade" href={`/social/copies/${encodeURIComponent(i.id)}`}>{t(locale, 'acc.copies.view')}</a>
        </div>
      </div>
      <dl className="acct-facts acct-facts--small">
        <div><dt>{t(locale, 'soc.invested')}</dt><dd><Money minor={i.investedMinor} currency={i.currency} /></dd></div>
        <div><dt>{t(locale, 'soc.result')}</dt><dd><Money minor={now - i.investedMinor} currency={i.currency} pnl /></dd></div>
        <div><dt>{t(locale, 'acc.copies.started')}</dt><dd>{formatDateTime(i.startedAt, { locale })}</dd></div>
      </dl>
    </article>
  );
}

function copyOrders(list: Investment[]): Record<BoardSort, string[]> {
  const now = (i: Investment) => (i.status === 'active' ? i.equityMinor : i.returnedMinor ?? 0n);
  const by = (f: (a: Investment, b: Investment) => number) => [...list].sort(f).map((i) => i.id);
  return {
    newest: by((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
    oldest: by((a, b) => a.startedAt.getTime() - b.startedAt.getTime()),
    'balance-high': by((a, b) => (now(b) > now(a) ? 1 : now(b) < now(a) ? -1 : 0)),
    'balance-low': by((a, b) => (now(a) > now(b) ? 1 : now(a) < now(b) ? -1 : 0)),
    name: by((a, b) => a.strategyName.localeCompare(b.strategyName)),
  };
}

function ArchivedRow({ a, locale }: { a: AccountView; locale: Locale }) {
  return (
    <article className="acct acct--archived" aria-labelledby={`acct-${a.id}`}>
      <Head a={a} locale={locale} />
      <div className="acct__body">
        <div className="acct__balance"><Money minor={a.balanceMinor} currency={a.currency} size="lg" /></div>
        <div className="acct__actions">
          <RestoreButton id={a.id} number={a.number} />
          <a className="h-btn h-btn--ghost h-btn--md" href={`/accounts/${encodeURIComponent(a.id)}#history`}>{t(locale, 'acc.menu.statements')}</a>
        </div>
      </div>
    </article>
  );
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, session, actor } = await requireActorSession();
  // Everything this page reads, at the same time (was one after another: slow tab and sort changes).
  const look = lookFlags();
  const copiesOn = look.isOn('accounts.copies');
  const photoOn = look.isOn('profile.photo');
  const [locale, list, security, sp, k, pref, copies, photo] = await Promise.all([
    currentLocale(),
    accounts().then((s) => s.list(actor)),
    identity().then((s) => s.securityOverview(user, session.id)),
    searchParams,
    kyc(),
    currentTerminal(),
    // My copies: only the signed-in customer's own investments (keyed by the session's user id).
    copiesOn ? social().then((s) => (s ? s.myInvestments({ userId: user.id, emailVerified: user.emailVerifiedAt !== null }) : [])).catch(() => null) : null,
    photoOn ? avatarMeta(user.id).catch(() => null) : null,
  ]);
  const parsed = parseBoardQuery(sp);
  // Real accounts only in the dashboard (flag dashboard.real_only): demo accounts are not listed here at all.
  const only = realOnly();
  const q = { ...parsed, tab: only ? ('real' as const) : parsed.tab ?? defaultTab(list) };
  const counts = { real: 0, demo: 0 };
  for (const a of list) if (a.status === 'active') counts[a.kind] += 1;
  // Real trading waits for the approved NID (same rule as deposits); demo is open at once.
  // When the check cannot run, the button shows the "verify" step: the trade server checks again anyway.
  const [allowance, prof, gName] = await Promise.all([
    k ? k.kyc.allowance(user.id) : null,
    k ? k.kyc.profile(user.id).catch(() => null) : null,
    identity().then((s) => s.googleName(user.id)).catch(() => null),
  ]);
  const locked = allowance ? allowance.tradingPaused : true;
  // Heading: the customer's middle name from the profile (owner's rule); else the name Google gave at sign-in
  // (same rule); else a name from the email address (owner, 2026-12-13: the person's name, never "My accounts").
  const name = heroName(prof?.firstName, prof?.lastName) ?? heroName(gName, null) ?? nameFromEmail(user.email);
  const trade = look.isOn('accounts.trade');
  const space = look.isOn('dashboard.space') && !look.isOn('dashboard.slate_look');
  // Create account (real) and, next to it, Create demo account (owner, 2026-12-13: as before).
  const create = (
    <>
      <a className="h-btn h-btn--secondary h-btn--lg" href={only ? '/accounts/new' : '/accounts/new?kind=real'}>{I.plus} {t(locale, 'acc.create')}</a>
      {only ? null : <a className="h-btn h-btn--secondary h-btn--lg" href="/accounts/new?kind=demo">{I.plus} {t(locale, 'acc.createDemo')}</a>}
    </>
  );
  // Everything for every tab and every order is worked out here; the browser only picks one, so switching
  // Real/Demo, the order or list/grid never loads the page again (owner, 2026-12-13).
  const kinds: BoardTab[] = only ? ['real'] : ['real', 'demo'];
  const per: Partial<Record<Tab, { orders: Record<BoardSort, string[]>; empty: React.ReactNode; after: React.ReactNode }>> = Object.fromEntries(kinds.map((tab) => {
    const { active, archived } = boardFor(list, tab, q.sort);
    const href = only ? '/accounts/new' : `/accounts/new?kind=${tab}`;
    return [tab, {
      orders: Object.fromEntries(BOARD_SORTS.map((s) => [s, sortAccounts(active, s).map((a) => a.id)])) as Record<BoardSort, string[]>,
      empty: <div className="accts__empty"><StateView state="empty" art="rocket" title={t(locale, 'acc.empty.title')} message={t(locale, tab === 'real' ? 'acc.empty.real' : 'acc.empty.demo')}
        action={<a className="h-btn h-btn--primary h-btn--md" href={href}>{t(locale, 'acc.create')}</a>} /></div>,
      after: archived.length ? (
        <details className="accts__archived">
          <summary><span>{t(locale, 'acc.archived.title')}</span> <span className="seg__n num">{archived.length}</span> {I.chevron}</summary>
          <p className="small">{t(locale, 'acc.archived.note')}</p>
          <div className="accts__list" data-view="list">
            {archived.map((a) => <ArchivedRow key={a.id} a={a} locale={locale} />)}
          </div>
        </details>
      ) : null,
    }];
  }));
  const rows: Record<string, React.ReactNode> = Object.fromEntries(list.filter((a) => a.status === 'active' && kinds.includes(a.kind)).map((a) => [a.id, <AccountRow key={a.id} a={a} locale={locale} locked={locked} pref={pref} trade={trade} />]));
  // My copies (flag accounts.copies): a third tab with the customer's copy-trading investments. When copy trading
  // cannot be read right now, the tab says so instead of showing an empty list.
  const tabs: Tab[] = copiesOn ? [...kinds, 'copies'] : kinds;
  if (copiesOn) {
    const mine = copies ?? [];
    for (const i of mine) rows[i.id] = <CopyRow key={i.id} i={i} locale={locale} />;
    per.copies = {
      orders: copyOrders(mine),
      empty: <div className="accts__empty">{copies === null
        ? <StateView state="error" title={t(locale, 'money.needDb')} />
        : <StateView state="empty" art="rocket" title={t(locale, 'soc.noCopies')} message={t(locale, 'soc.noCopiesText')} action={<a className="h-btn h-btn--primary h-btn--md" href="/social">{t(locale, 'acc.copies.browse')}</a>} />}</div>,
      after: null,
    };
  }
  const startTab: Tab = copiesOn && sp.tab === 'copies' ? 'copies' : q.tab;
  const tabCount = (tab: Tab) => (tab === 'copies' ? (copies ?? []).filter((i) => i.status === 'active').length : counts[tab]);
  const tabLabel = (tab: Tab) => t(locale, tab === 'real' ? 'acc.tab.real' : tab === 'demo' ? 'acc.tab.demo' : 'acc.tab.copies');

  return (
    <div className="page accts">
      {space ? (
        <SpaceHero locale={locale} title={name} real={counts.real} demo={only ? null : counts.demo} twoStep={!!security.totp || security.passkeys.length > 0} action={create}
          photo={photoOn ? <ProfilePhoto startVersion={photo?.version ?? null} /> : undefined} />
      ) : (
        <header className="page__head row row--between">
          <h1>{name || t(locale, 'acc.title')}</h1>
          <div className="space-hero__actions">{create}</div>
        </header>
      )}
      {/* The "confirm your email" banner was removed at the owner's request (2026-12-13); deposits still need a confirmed email on the server. */}
      {!security.totp && security.passkeys.length === 0 ? (
        <Banner tone="info" title={t(locale, 'home.secureTitle')} action={<a className="h-btn h-btn--secondary h-btn--md" href="/security">{t(locale, 'sec.totp.start')}</a>}>{t(locale, 'home.secureText')}</Banner>
      ) : null}

      <BoardList rows={rows} per={per} startTab={startTab} startSort={q.sort} startView={q.view}
        tabs={tabs.length > 1 ? tabs.map((tab) => ({ id: tab, label: tabLabel(tab), count: tabCount(tab) })) : null}
        icons={{ sort: I.sort, chevron: I.chevron, list: I.list, grid: I.grid }} />
    </div>
  );
}

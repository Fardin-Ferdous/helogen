'use client';
// Terminal header (reference layout): Helogen logo on the left; on the right the account pill (Real/Demo badge,
// number and account switch | balance and account menu), Deposit, theme, notices, apps and profile.
import { useState } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { logoutAction } from '../../../(auth)/actions';
import { Icon, I } from './icons';
import { Pop } from './pop';
import { TopUpForm, type TopUpSource } from './top-up';

export interface AccountChoice { id: string; number: string; kind: 'real' | 'demo'; currency: string; type: string; balance: string }
export interface TerminalNotice { id: string; tone: string; text: string; href: string | null }
/** Account figures for the balance panel (already formatted). */
export interface AccountFigures { balance: string; equity: string; margin: string; free: string; level: string; leverage: string }

const APPS: readonly { href: string; key: 'nav.accounts' | 'tm.app.markets' | 'nav.deposit' | 'tm.app.withdraw' | 'tm.app.transfer' | 'tm.app.history' | 'tm.app.analytics' | 'tm.app.performance' | 'tm.app.support' }[] = [
  { href: '/accounts', key: 'nav.accounts' }, { href: '/markets', key: 'tm.app.markets' }, { href: '/deposit', key: 'nav.deposit' },
  { href: '/withdraw', key: 'tm.app.withdraw' }, { href: '/transfer', key: 'tm.app.transfer' }, { href: '/history', key: 'tm.app.history' },
  { href: '/analytics', key: 'tm.app.analytics' }, { href: '/performance', key: 'tm.app.performance' }, { href: '/support', key: 'tm.app.support' },
];
const FIGS: readonly { k: keyof AccountFigures; label: MessageKey; help: MessageKey }[] = [
  { k: 'balance', label: 'tm.fig.balance', help: 'tm.fig.balanceHelp' }, { k: 'equity', label: 'tm.fig.equity', help: 'tm.fig.equityHelp' },
  { k: 'margin', label: 'tm.fig.margin', help: 'tm.fig.marginHelp' }, { k: 'free', label: 'tm.fig.free', help: 'tm.fig.freeHelp' },
  { k: 'level', label: 'tm.fig.level', help: 'tm.fig.levelHelp' }, { k: 'leverage', label: 'tm.fig.leverage', help: 'tm.fig.leverageHelp' },
];
const HIDDEN = '••••••';

function AccountList({ accounts, accountId, hidden, onPick }: { accounts: readonly AccountChoice[]; accountId: string; hidden: boolean; onPick: () => void }) {
  const { t } = useUI();
  return (
    <>
      <p className="tm-menu__title">{t('tm.acct.switch')}</p>
      <div className="tm-acctlist">
        {accounts.map((a) => (
          <a key={a.id} role="menuitem" className={`tm-acctlist__row${a.id === accountId ? ' is-on' : ''}`} href={`/terminal/${encodeURIComponent(a.id)}`} onClick={onPick} aria-current={a.id === accountId ? 'true' : undefined}>
            <span className="tm-acctlist__top"><span className={`tm-kind tm-kind--${a.kind} tm-kind--sm`}>{t(a.kind === 'real' ? 'ht.real' : 'ht.demo')}</span>
              <span className="tm-muted"># {a.number} {a.type}</span></span>
            <span className="tm-acctlist__bal"><b>{hidden ? HIDDEN : a.balance}</b> <span className="tm-muted">{a.currency}</span></span>
          </a>
        ))}
      </div>
      <a role="menuitem" className="tm-menu__item tm-menu__foot" href="/accounts">{t('tm.acct.manage')}<Icon d={I.external} size={16} /></a>
    </>
  );
}

export function TerminalHeader({ me, accounts, accountId, figures, hidden, onHidden, onLog, onDeposit, topUp, demoHref, onRefresh, theme, onTheme, themeOn, notices, avatarSrc, email }: {
  me: AccountChoice | undefined; accounts: readonly AccountChoice[]; accountId: string; figures: AccountFigures; hidden: boolean; onHidden: (v: boolean) => void;
  onLog: () => void; onDeposit: () => void;
  /** Real account with a same-currency wallet: Top Up moves money in from the wallet. */
  topUp: TopUpSource | null; demoHref: string | null; onRefresh: () => void;
  theme: 'dark' | 'light'; onTheme: () => void; themeOn: boolean; notices: readonly TerminalNotice[]; avatarSrc: string | null; email: string;
}) {
  const { t } = useUI();
  const kind = me?.kind ?? 'demo';
  const [sub, setSub] = useState<null | 'switch' | 'topup'>(null);
  const top = (close: () => void) => {
    if (me?.kind === 'real' && topUp) { setSub('topup'); return; }
    close();
    if (me?.kind === 'demo' && demoHref) window.location.assign(demoHref); else onDeposit();
  };
  return (
    <header className="tm-header">
      <a className="tm-logo" href="/accounts" aria-label={t('ht.myAccounts')}>
        <span className="h-brand__mark" aria-hidden="true" />
        <span>{t('brand.company')}</span>
      </a>
      <div className="tm-header__right">
        <div className="tm-acct">
          <Pop label={t('tm.acct.switch')} btnClass="tm-acct__switch" className="tm-pop--acct" trigger={<>
            <span className={`tm-kind tm-kind--${kind}`}>{t(kind === 'real' ? 'ht.real' : 'ht.demo')}</span>
            <span className="tm-num">#{me?.number ?? '—'}</span>
            <Icon d={I.chevDown} size={18} />
          </>}>
            {(close) => <AccountList accounts={accounts} accountId={accountId} hidden={hidden} onPick={close} />}
          </Pop>
          <span className="tm-acct__sep" aria-hidden="true" />
          <Pop label={t('tm.acctMenu')} btnClass="tm-acct__more" className="tm-pop--acct" onClosed={() => setSub(null)} trigger={<>
            <span className="tm-acct__bal tm-num">{hidden ? HIDDEN : `${figures.balance} ${me?.currency ?? ''}`.trim()}</span><Icon d={I.dots} size={18} />
          </>}>
            {(close) => sub === 'topup' && topUp ? (
              <TopUpForm source={topUp} onDone={onRefresh} onCancel={() => setSub(null)} />
            ) : sub === 'switch' ? (
              <>
                <button type="button" className="tm-menu__item tm-menu__back" onClick={() => setSub(null)}><Icon d={I.chevLeft} size={16} />{t('tm.back')}</button>
                <AccountList accounts={accounts} accountId={accountId} hidden={hidden} onPick={() => { setSub(null); close(); }} />
              </>
            ) : (
              <div className="tm-figs">
                <dl className="tm-figs__list">
                  {FIGS.map((f) => (
                    <div key={f.k} className="tm-figs__row">
                      <dt>{t(f.label)}</dt>
                      <dd className="tm-num">{hidden && f.k !== 'leverage' && f.k !== 'level' ? HIDDEN : `${figures[f.k]}${f.k !== 'leverage' && f.k !== 'level' && figures[f.k] !== '—' ? ` ${me?.currency ?? ''}` : ''}`}</dd>
                      <span className="tm-help" role="img" aria-label={t(f.help)} title={t(f.help)}>?</span>
                    </div>
                  ))}
                </dl>
                <button type="button" className="tm-btn tm-btn--soft tm-figs__top" onClick={() => top(close)}>{t('tm.acct.topUp')}</button>
                <hr className="tm-menu__sep" />
                <label className="tm-switch"><span>{t('tm.acct.hide')}</span>
                  <input type="checkbox" role="switch" checked={hidden} onChange={(e) => onHidden(e.target.checked)} /></label>
                <button type="button" className="tm-menu__item" onClick={() => { onLog(); close(); }}>{t('tm.acct.log')}<Icon d={I.external} size={16} /></button>
                <hr className="tm-menu__sep" />
                <button type="button" className="tm-menu__item tm-menu__next" onClick={() => setSub('switch')}>{t('tm.acct.switch')}<Icon d={I.chevRight} size={18} /></button>
              </div>
            )}
          </Pop>
        </div>
        <button type="button" className="tm-deposit" onClick={onDeposit}><Icon d={I.deposit} size={20} /><span className="tm-hide-sm">{t('ht.deposit')}</span></button>
        {themeOn ? (
          <button type="button" className="tm-hb" onClick={onTheme} aria-label={t(theme === 'dark' ? 'tm.theme.light' : 'tm.theme.dark')} title={t(theme === 'dark' ? 'tm.theme.light' : 'tm.theme.dark')}>
            <Icon d={theme === 'dark' ? I.moon : I.sun} size={22} />
          </button>
        ) : null}
        <Pop label={t('tm.notices')} align="end" btnClass="tm-hb" trigger={<><Icon d={I.bell} size={22} />{notices.length ? <span className="tm-dot" aria-hidden="true" /> : null}</>}>
          {() => notices.length ? notices.map((n) => (
            n.href ? <a key={n.id} role="menuitem" className={`tm-menu__item tm-notice tm-notice--${n.tone}`} href={n.href}>{n.text}</a>
              : <p key={n.id} className={`tm-menu__note tm-notice tm-notice--${n.tone}`}>{n.text}</p>
          )) : <p className="tm-menu__note">{t('tm.notices.none')}</p>}
        </Pop>
        <Pop label={t('tm.apps')} align="end" btnClass="tm-hb" trigger={<Icon d={I.grid} size={22} />}>
          {(close) => (
            <div className="tm-apps">
              {APPS.map((a) => <a key={a.href} role="menuitem" className="tm-menu__item" href={a.href} onClick={close}>{t(a.key)}</a>)}
            </div>
          )}
        </Pop>
        <Pop label={t('tm.profile')} align="end" btnClass="tm-hb tm-hb--avatar" trigger={avatarSrc
          ? <img src={avatarSrc} alt="" width={26} height={26} /> : <Icon d={I.user} size={24} />}>
          {(close) => (
            <>
              <p className="tm-menu__note tm-muted">{email}</p>
              <a role="menuitem" className="tm-menu__item" href="/settings" onClick={close}>{t('tm.app.settings')}</a>
              <a role="menuitem" className="tm-menu__item" href="/security" onClick={close}>{t('tm.app.security')}</a>
              <form action={logoutAction}><button type="submit" role="menuitem" className="tm-menu__item">{t('auth.logout')}</button></form>
            </>
          )}
        </Pop>
      </div>
    </header>
  );
}

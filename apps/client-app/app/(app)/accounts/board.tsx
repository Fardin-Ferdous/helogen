'use client';
// "My accounts" pieces that need the browser: the Trade chooser and the Restore button.
// The server checks the user and the account again for every action (actions.ts, prefs-actions.ts).
import { useActionState, useEffect, useId, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Button, Banner, useUI } from '@helogen/ui';
import { setPrefAction } from '../../prefs-actions';
import { reinstateAction, type AccState } from './actions';

export type TerminalPref = 'ask' | 'web' | 'desktop';

const DOWNLOAD: Record<string, string> = {
  mt5: 'https://www.metatrader5.com/en/download',
};
const PLATFORM: Record<string, string> = { helogen: 'Helogen Terminal', mt5: 'MetaTrader 5' };

const Arrow = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);
export const TradeIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M7 4v16M17 4v16" /><rect x="4.5" y="8" width="5" height="7" rx="1" /><rect x="14.5" y="6" width="5" height="9" rx="1" /></svg>
);

export function TradeButton({ id, number, platform, server, locked, pref }: {
  id: string; number: string; platform: string; server: string; locked: boolean; pref: TerminalPref;
}) {
  const { t } = useUI();
  const router = useRouter();
  const dlg = useRef<HTMLDialogElement>(null);
  const [always, setAlways] = useState(false);
  const titleId = useId();
  const name = PLATFORM[platform] ?? platform.toUpperCase();
  const webHref = `/terminal/${encodeURIComponent(id)}`;
  const deskHref = DOWNLOAD[platform] ?? DOWNLOAD.mt5!;

  // Close when the page changes underneath (e.g. after a refresh).
  useEffect(() => () => dlg.current?.close(), []);

  const remember = async (choice: 'web' | 'desktop') => {
    if (!always) return;
    await setPrefAction('terminal', choice);
    router.refresh();
  };

  const label = <><TradeIcon /> {t('acc.trade')}</>;
  // A saved choice skips the chooser, like the reference. Locked real accounts always see why.
  // Helogen-platform accounts trade in the Helogen Terminal only (no desktop app to choose).
  if (!locked && (pref === 'web' || platform === 'helogen')) return <a className="h-btn h-btn--primary h-btn--md acct__trade" href={webHref} target="_blank" rel="noopener">{label}</a>;
  if (!locked && pref === 'desktop') return <a className="h-btn h-btn--primary h-btn--md acct__trade" href={deskHref} target="_blank" rel="noopener noreferrer">{label}</a>;

  return (
    <>
      <button type="button" className="h-btn h-btn--primary h-btn--md acct__trade" aria-haspopup="dialog" onClick={() => dlg.current?.showModal()}>{label}</button>
      <dialog ref={dlg} className="tc" aria-labelledby={titleId} onClick={(e) => { if (e.target === dlg.current) dlg.current?.close(); }}>
        <div className="tc__box">
          <div className="tc__head">
            <h2 id={titleId}>{t('tc.title')}</h2>
            <button type="button" className="h-iconbtn" aria-label={t('tc.close')} onClick={() => dlg.current?.close()}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          {locked ? (
            <div className="stack">
              <Banner tone="pending" title={t('tc.locked')}>{t('tc.lockedText')}</Banner>
              <div><a className="h-btn h-btn--primary h-btn--md" href="/verification">{t('tc.complete')}</a></div>
            </div>
          ) : (
            <>
              <p className="small tc__lead">{t('tc.lead', { number })}</p>
              <ul className="tc__opts">
                <li>
                  <a className="tc__opt" href={webHref} target="_blank" rel="noopener" onClick={() => { void remember('web'); dlg.current?.close(); }}>
                    <span className="tc__logo tc__logo--web" aria-hidden="true">H</span>
                    <span className="tc__txt"><strong>{t('tc.web')}</strong><span>{t('tc.webText')}</span></span>
                    <Arrow />
                  </a>
                </li>
                <li>
                  <a className="tc__opt" href={deskHref} target="_blank" rel="noopener noreferrer" onClick={() => { void remember('desktop'); dlg.current?.close(); }}>
                    <span className="tc__logo" aria-hidden="true">{platform.toUpperCase()}</span>
                    <span className="tc__txt"><strong>{t('tc.desktop', { platform: name })}</strong><span>{t('tc.desktopText', { platform: name })}</span></span>
                    <Arrow />
                  </a>
                </li>
              </ul>
              <details className="tc__other">
                <summary>{t('tc.other')}</summary>
                <p className="small">{t('tc.login')}</p>
                <dl className="acct-facts acct-facts--small">
                  <div><dt>{t('ord.account')}</dt><dd className="num">{number}</dd></div>
                  <div><dt>{t('acc.server')}</dt><dd>{server}</dd></div>
                </dl>
                <p className="small">{t('tc.loginPw')}</p>
              </details>
              <label className="tc__always">
                <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
                <span><span>{t('tc.always')}</span><span className="small">{t('tc.alwaysNote')}</span></span>
              </label>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

function RestoreSubmit({ number }: { number: string }) {
  const { t } = useUI();
  const { pending } = useFormStatus();
  return <Button type="submit" variant="secondary" loading={pending} aria-label={t('acc.restoreLabel', { number })}>{t('acc.restore')}</Button>;
}

export function RestoreButton({ id, number }: { id: string; number: string }) {
  const { t } = useUI();
  const [s, act] = useActionState(reinstateAction, {} as AccState);
  return (
    <form action={act} className="acct__restore">
      <input type="hidden" name="id" value={id} />
      <RestoreSubmit number={number} />
      {s.message ? <span role={s.ok ? 'status' : 'alert'} className={s.ok ? 'small' : 'small acct__err'}>{s.ok ? t('acc.restored') : s.message}</span> : null}
    </form>
  );
}

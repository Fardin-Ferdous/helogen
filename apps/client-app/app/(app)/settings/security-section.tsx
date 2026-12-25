'use client';
// Settings > Security (owner's screenshots, 2026-12-13): Login details, 2-Step verification, Device & account
// security. Password and 2-step changes happen on the Security page (they need "confirm it is you" first);
// "Terminate" only sends a closure request to the team after a confirmation, nothing is deleted here.
import { useActionState, useRef } from 'react';
import { Banner, useUI } from '@helogen/ui';
import { requestClosureAction, logoutOthersFromSettingsAction, type SecState } from '../security/actions';

export function SecuritySection({ login, twoStep, otherSessions }: { login: string; twoStep: 'app' | 'off'; otherSessions: number }) {
  const { t } = useUI();
  const dlg = useRef<HTMLDialogElement>(null);
  const [state, close, busy] = useActionState<SecState, FormData>(requestClosureAction, {});
  return (
    <section className="ss" aria-labelledby="ss-title">
      <h2 id="ss-title" className="ss-h1">{t('set.sec.title')}</h2>

      <h3 className="ss-h2">{t('set.sec.login')}</h3>
      <p className="ss-lead">{t('set.sec.loginLead')}</p>
      <div className="ss-box">
        <div className="ss-row"><span>{t('set.sec.loginLabel')}</span><strong>{login}</strong><span /></div>
        <div className="ss-row"><span>{t('set.sec.password')}</span><strong aria-label={t('set.sec.passwordHidden')}>•••••••••••</strong>
          <a className="ss-btn" href="/security#password">{t('set.sec.change')}</a></div>
      </div>

      <h3 className="ss-h2">{t('set.sec.twoStep')}</h3>
      <p className="ss-lead">{t('set.sec.twoStepLead')}</p>
      <div className="ss-box">
        <div className="ss-row"><span>{t('set.sec.method')}</span><strong>{twoStep === 'app' ? t('set.sec.methodApp') : t('set.sec.methodOff')}</strong>
          <a className="ss-btn" href="/security#two-step">{t(twoStep === 'app' ? 'set.sec.change' : 'set.sec.turnOn')}</a></div>
      </div>

      <h3 className="ss-h2">{t('set.sec.device')}</h3>
      {state.message ? <Banner tone={state.ok ? 'success' : 'error'} title={state.message} /> : null}
      <div className="ss-box">
        <div className="ss-row ss-row--2"><span>{t('set.sec.othersText', { n: String(otherSessions) })}</span>
          <form action={logoutOthersFromSettingsAction}>
            <button type="submit" className="ss-btn ss-btn--danger" disabled={otherSessions === 0}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" /></svg>
              {t('set.sec.othersBtn')}</button>
          </form></div>
        <div className="ss-row ss-row--2"><span>{t('set.sec.closeText')}</span>
          <button type="button" className="ss-btn ss-btn--danger" onClick={() => dlg.current?.showModal()}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
            {t('set.sec.closeBtn')}</button></div>
      </div>

      <dialog ref={dlg} className="ss-dlg" aria-labelledby="ss-dlg-title">
        <form action={(fd) => { close(fd); dlg.current?.close(); }} className="stack">
          <h2 id="ss-dlg-title">{t('set.sec.closeTitle')}</h2>
          <p>{t('set.sec.closeWarn')}</p>
          <label className="check"><input type="checkbox" name="confirm" required /> <span>{t('set.sec.closeTick')}</span></label>
          <div className="row">
            <button type="button" className="h-btn h-btn--secondary h-btn--md" onClick={() => dlg.current?.close()}>{t('set.sec.cancel')}</button>
            <button type="submit" className="h-btn h-btn--danger h-btn--md" disabled={busy}>{t('set.sec.closeSend')}</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

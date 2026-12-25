import type { Metadata } from 'next';
import { t, Card, Banner, StatusPill, type MessageKey, type Tone } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { kyc } from '@/lib/kyc';
import { usd, dateText } from './shared';

export const metadata: Metadata = { title: 'Verification' };

const TONE: Record<string, Tone> = { done: 'success', pending: 'pending', rejected: 'error', todo: 'neutral' };
const LINK: Record<string, string | null> = { email: null, phone: '/verification/phone', profile: '/verification/profile', identity: '/verification/documents?kind=identity', residence: '/verification/documents?kind=residence' };

export default async function VerificationPage() {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const k = await kyc();
  if (!k) return <div className="page"><header className="page__head"><h1>{t(locale, 'kyc.title')}</h1></header><Banner tone="error" title={t(locale, 'kyc.needDb')} /></div>;
  const st = await k.kyc.status(user.id);
  const daysLeft = st.deadline ? Math.max(0, Math.ceil((st.deadline.getTime() - Date.now()) / 86_400_000)) : null;
  // Proof of address is optional now: full verification = email, phone, profile and the NID approved by our team.
  const steps = (['email', 'phone', 'profile', 'identity'] as const);
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'kyc.title')}</h1><p>{t(locale, 'kyc.lead')}</p></header>
      <div className="stack">
        {st.underReview ? <Banner tone="error" title={t(locale, 'kyc.review')} /> : null}
        {!st.underReview && st.expired ? <Banner tone="error" title={t(locale, 'kyc.expired')} /> : null}
        {!st.underReview && !st.expired && st.deadline && st.level !== 'full'
          ? <Banner tone="pending" title={t(locale, 'kyc.deadline', { days: String(daysLeft), date: dateText(locale, st.deadline) })} /> : null}
        <Card>
          <div className="row">
            <StatusPill tone={st.level === 'full' ? 'success' : st.level === 'basic' ? 'pending' : 'neutral'}>{t(locale, `kyc.level.${st.level}`)}</StatusPill>
          </div>
          <p>{t(locale, `kyc.levelNote.${st.level}`, { cap: usd(st.capMicroUsd ?? 0n) })}</p>
          {st.capMicroUsd !== null && st.level !== 'none'
            ? <p className="small">{t(locale, 'kyc.deposited', { amount: usd(st.depositedMicroUsd < st.capMicroUsd ? st.depositedMicroUsd : st.capMicroUsd), cap: usd(st.capMicroUsd) })}</p> : null}
        </Card>
        {st.steps.identity === 'pending' ? <Banner tone="pending" title={t(locale, 'kyc.pendingStaff')} /> : null}
        <ol className="steps">
          {steps.map((s, i) => {
            const state = st.steps[s];
            const href = LINK[s];
            const reason = s === 'identity' ? st.rejectReasons.identity : null;
            const firstTwo = st.steps.phone === 'done' && st.steps.profile === 'done';
            const reachable = href && (s === 'phone' || s === 'profile' || firstTwo);
            return (
              <li key={s} className="steps__item">
                <span className="steps__num" aria-hidden="true">{state === 'done' ? '✓' : i + 1}</span>
                <div className="steps__body">
                  <strong>{t(locale, `kyc.step.${s}` as MessageKey)}</strong>
                  <span className="small">{t(locale, `kyc.stepNote.${s}` as MessageKey)}</span>
                  {reason ? <span className="small h-text-error">{t(locale, 'kyc.reason', { reason })}</span> : null}
                </div>
                <StatusPill tone={TONE[state]!}>{t(locale, `kyc.state.${state}` as MessageKey)}</StatusPill>
                {/* NID still to do (owner, 2026-12-08): "Verify now" next to it; until phone and profile are done it opens the next of those. */}
                {s === 'identity' && state === 'todo'
                  ? <a className="h-btn h-btn--primary h-btn--md steps__act" href={firstTwo ? href! : (st.steps.phone !== 'done' ? LINK.phone! : LINK.profile!)}>{t(locale, 'kyc.verifyNow')}</a>
                  : null}
                {/* Verified documents are final, and the profile locks once identity is verified (support changes it). */}
                {reachable && state !== 'pending' && !(s === 'identity' && state === 'todo') && !(state === 'done' && (s === 'identity' || (s === 'profile' && st.steps.identity === 'done')))
                  ? <a className={`h-btn h-btn--${state === 'todo' ? 'primary' : 'secondary'} h-btn--md steps__act`} href={href}>{t(locale, state === 'todo' ? 'kyc.start' : state === 'rejected' ? 'kyc.retry' : 'kyc.edit')}</a>
                  : null}
                {/* Keeps the status pills in one column when a row has no button. */}
                {!(s === 'identity' && state === 'todo') && !(reachable && state !== 'pending' && !(state === 'done' && (s === 'identity' || (s === 'profile' && st.steps.identity === 'done'))))
                  ? <span className="steps__act" aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

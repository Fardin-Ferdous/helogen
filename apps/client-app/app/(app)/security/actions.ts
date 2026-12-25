'use server';
// Security settings. Each action checks the session itself; changes also need a fresh "confirm it is you".
import { revalidatePath } from 'next/cache';
import { identity } from '@/lib/identity';
import { requireUser, currentLocale } from '@/lib/session';
import { t } from '@helogen/ui';
import { say } from '@/lib/words';

export interface SecState { ok?: boolean; message?: string; secret?: string; uri?: string; codes?: string[]; needReauth?: boolean; errors?: Partial<Record<string, string>> }

export async function reauthAction(_prev: SecState, fd: FormData): Promise<SecState> {
  const sess = await requireUser();
  const ok = await (await identity()).reauthenticate(sess, {
    password: String(fd.get('password') ?? '').slice(0, 256) || undefined,
    code: String(fd.get('code') ?? '').slice(0, 7) || undefined,
  });
  if (ok) revalidatePath('/security');
  return ok ? { ok: true } : { message: t(await currentLocale(), 'msg.badCode') };
}

export async function startTotpAction(_prev: SecState): Promise<SecState> {
  const r = await (await identity()).beginTotpEnrolment(await requireUser());
  return r.ok ? { secret: r.secret, uri: r.uri } : { needReauth: true };
}

export async function confirmTotpAction(prev: SecState, fd: FormData): Promise<SecState> {
  const r = await (await identity()).confirmTotpEnrolment(await requireUser(), String(fd.get('code') ?? '').slice(0, 7));
  // No page refresh here: the codes must stay on screen until the person says they saved them.
  if (r.ok) return { ok: true, codes: r.recoveryCodes };
  if (r.reason === 'reauth') return { needReauth: true };
  return { ...prev, codes: undefined, message: t(await currentLocale(), 'msg.badCode') };
}

export async function unlinkGoogleAction(): Promise<void> {
  const sess = await requireUser();
  const r = await (await identity()).unlinkGoogle(sess);
  const { redirect } = await import('next/navigation');
  redirect(`/security?google=${r.ok ? 'removed' : 'reauth'}`);
}

export async function logoutOthersAction(): Promise<void> {
  const { user, session } = await requireUser();
  await (await identity()).logoutOthers(user.id, session.id);
  revalidatePath('/security');
}

export async function phishCodeAction(_prev: SecState, fd: FormData): Promise<SecState> {
  const r = await (await identity()).setAntiPhishingCode(await requireUser(), fd.get('code'));
  const locale = await currentLocale();
  if (r.ok) { revalidatePath('/security'); return { ok: true, message: t(locale, 'sec.saved') }; }
  return r.reason === 'reauth' ? { needReauth: true } : { message: t(locale, 'sec.phish.lead') };
}

export async function changePasswordAction(_prev: SecState, fd: FormData): Promise<SecState> {
  const r = await (await identity()).changePassword(await requireUser(), fd.get('current'), fd.get('next'));
  const locale = await currentLocale();
  if (r.ok) { revalidatePath('/security'); return { ok: true, message: t(locale, 'sec.password.done') }; }
  return { errors: Object.fromEntries(Object.entries(r.errors).map(([k, v]) => [k, say(locale, v)])) };
}

export async function removePasskeyAction(fd: FormData): Promise<void> {
  await (await identity()).removePasskey(await requireUser(), String(fd.get('id') ?? '').slice(0, 64));
  revalidatePath('/security');
}

export async function newCodesAction(_prev: SecState): Promise<SecState> {
  const r = await (await identity()).regenerateRecoveryCodes(await requireUser());
  if (r.ok) return { codes: r.codes };
  return r.reason === 'reauth' ? { needReauth: true } : {};
}

/** Settings > Security (owner 2026-12-13): log out everywhere else, back on the Settings page. */
export async function logoutOthersFromSettingsAction(): Promise<void> {
  const { user, session } = await requireUser();
  await (await identity()).logoutOthers(user.id, session.id);
  revalidatePath('/settings');
}

/**
 * "Terminate Helogen account": the customer asks for closure; nothing is deleted here. It opens an account ticket
 * for the team, who first settle balances and open trades (money rules) and then close the account. Needs the
 * customer to tick the confirmation; rate limits of the support service apply.
 */
export async function requestClosureAction(_prev: SecState, fd: FormData): Promise<SecState> {
  const { user } = await requireUser();
  const locale = await currentLocale();
  if (fd.get('confirm') !== 'on') return { ok: false, message: t(locale, 'set.sec.closeConfirmNeeded') };
  const { supportServices } = await import('@/lib/support');
  const s = await supportServices();
  if (!s) return { ok: false, message: t(locale, 'set.sec.closeFailed') };
  const r = await s.support.openTicket({ userId: user.id }, { category: 'account', subject: 'Close my Helogen account', message: 'Please close my Helogen account. I understand this cannot be undone.' });
  return r.ok ? { ok: true, message: t(locale, 'set.sec.closeSent', { ref: r.ticket.ref }) } : { ok: false, message: t(locale, 'set.sec.closeFailed') };
}

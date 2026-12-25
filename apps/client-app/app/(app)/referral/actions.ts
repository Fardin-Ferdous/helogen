'use server';
// Partner application. Checks the signed-in user itself.
import { revalidatePath } from 'next/cache';
import { t, type MessageKey } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';

export interface ApplyState { ok?: boolean; message?: string; values?: Record<string, string> }
const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);

export async function applyPartnerAction(_prev: ApplyState, fd: FormData): Promise<ApplyState> {
  const { user } = await requireUser();
  const s = await supportServices();
  const locale = await currentLocale();
  if (!s) return { message: t(locale, 'sup.err.unavailable') };
  const values = { website: str(fd, 'website', 240), plan: str(fd, 'plan', 700) };
  const r = await s.growth.applyPartner({ userId: user.id, emailVerified: user.emailVerifiedAt !== null }, values);
  if (!r.ok) return { message: t(locale, `ref.err.${r.error}` as MessageKey), values };
  revalidatePath('/referral');
  return { ok: true, message: t(locale, 'ref.applied') };
}

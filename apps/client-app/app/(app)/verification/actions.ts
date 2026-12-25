'use server';
// Verification actions. Each checks the signed-in user itself; the KYC service checks everything again.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { t } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { kyc } from '@/lib/kyc';
import { say } from '@/lib/words';

export interface KycState { ok?: boolean; message?: string; code?: string; fields?: Record<string, string>; values?: Record<string, string>; phone?: string; warning?: string | null; reviewUrl?: string | null }
const str = (fd: FormData, k: string, max = 120) => String(fd.get(k) ?? '').slice(0, max);
const PROFILE_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'nationality', 'residence', 'address', 'city', 'postalCode', 'employment', 'income', 'netWorth', 'sourceOfFunds', 'experience', 'purpose'] as const;

async function unavailable(): Promise<KycState> { return { ok: false, message: t(await currentLocale(), 'kyc.needDb') }; }

export async function sendCodeAction(_prev: KycState, fd: FormData): Promise<KycState> {
  const { user } = await requireUser();
  const k = await kyc();
  if (!k) return unavailable();
  const phone = str(fd, 'phone', 30);
  const r = await k.kyc.sendPhoneCode(user.id, phone);
  if (!r.ok) return { ok: false, code: r.code, message: say(await currentLocale(), r.message), values: { phone } };
  return { ok: true, phone: phone.replace(/[\s().-]/g, '') };
}

export async function verifyCodeAction(prev: KycState, fd: FormData): Promise<KycState> {
  const { user } = await requireUser();
  const k = await kyc();
  if (!k) return unavailable();
  const r = await k.kyc.verifyPhone(user.id, str(fd, 'code', 10));
  if (!r.ok) return { ok: true, phone: prev.phone, code: r.code, message: say(await currentLocale(), r.message) };
  revalidatePath('/verification');
  redirect('/verification');
}

export async function saveProfileAction(_prev: KycState, fd: FormData): Promise<KycState> {
  const { user } = await requireUser();
  const k = await kyc();
  if (!k) return unavailable();
  const raw = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, str(fd, f)]));
  const r = await k.kyc.saveProfile(user.id, raw);
  const locale = await currentLocale();
  if (!r.ok) {
    const fields = 'fields' in r && r.fields ? Object.fromEntries(Object.entries(r.fields).map(([f, m]) => [f, say(locale, m) ?? m])) : undefined;
    return { ok: false, code: r.code, message: say(locale, r.message), fields, values: raw };
  }
  revalidatePath('/verification');
  return { ok: true, message: t(locale, 'kyc.profile.saved'), warning: r.warning, values: raw };
}

export async function submitDocsAction(_prev: KycState, fd: FormData): Promise<KycState> {
  const { user } = await requireUser();
  const k = await kyc();
  if (!k) return unavailable();
  // Hidden inputs "file_front", "file_back", "file_page" hold the ids returned by the upload route.
  const files = (['front', 'back', 'page'] as const).map((side) => ({ side, id: str(fd, `file_${side}`, 40) })).filter((f) => f.id);
  const r = await k.kyc.submit(user.id, { kind: str(fd, 'kind', 20), docType: str(fd, 'docType', 30), files });
  if (!r.ok) return { ok: false, code: r.code, message: say(await currentLocale(), r.message) };
  revalidatePath('/verification');
  // No review link: a person in the Admin CMS checks the NID.
  return { ok: true, message: t(await currentLocale(), 'kyc.doc.sent'), reviewUrl: null };
}


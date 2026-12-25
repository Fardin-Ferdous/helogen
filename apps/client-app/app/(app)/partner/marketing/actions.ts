'use server';
// Partner tracking links (Step 21). Each action checks the signed-in user and that they are an active partner.
import { revalidatePath } from 'next/cache';
import { t } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { controls } from '@/lib/controls';

export interface CampaignState { ok?: boolean; message?: string }
const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);

async function partner() {
  const { user } = await requireUser();
  const s = await supportServices();
  if (!s || !controls().flags.isOn('partners.marketing')) return null;
  if (!(await s.growth.requirePartner(user.id).catch(() => null))) return null;
  return { userId: user.id, marketing: s.marketing };
}

export async function createCampaignAction(_prev: CampaignState, fd: FormData): Promise<CampaignState> {
  const locale = await currentLocale();
  const p = await partner();
  if (!p) return { message: t(locale, 'mk.err.partner') };
  const r = await p.marketing.createCampaign(p.userId, { name: str(fd, 'name', 80) });
  if (!r.ok) return { message: t(locale, `mk.err.${r.error}`) };
  revalidatePath('/partner/marketing');
  return { ok: true, message: t(locale, 'mk.created') };
}

export async function archiveCampaignAction(fd: FormData): Promise<void> {
  const p = await partner();
  if (!p) return;
  await p.marketing.archiveCampaign(p.userId, str(fd, 'id', 40));
  revalidatePath('/partner/marketing');
}

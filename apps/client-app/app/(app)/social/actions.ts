'use server';
// Copy-trading actions. Each checks the signed-in user itself; starting a copy carries a one-time request key
// made when the page was shown, so a double click or a retry starts ONE copy and takes the money once.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { t, type MessageKey } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { social } from '@/lib/social';

export interface SocialState { ok?: boolean; message?: string; code?: string; values?: Record<string, string> }
const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);
const keep = (fd: FormData, keys: string[]) => Object.fromEntries(keys.map((k) => [k, str(fd, k, 300)]));
const asActor = (user: { id: string; emailVerifiedAt: Date | null }) => ({ userId: user.id, emailVerified: user.emailVerifiedAt !== null });
const err = async (code: string, values?: Record<string, string>): Promise<SocialState> => ({ ok: false, code, message: t(await currentLocale(), `soc.err.${code}` as MessageKey), values });

export async function startCopyAction(_prev: SocialState, fd: FormData): Promise<SocialState> {
  const { user } = await requireUser();
  const a = asActor(user);
  const s = await social();
  if (!s) return err('unavailable');
  const r = await s.startCopy(a, { strategyId: str(fd, 'strategyId', 40), amount: str(fd, 'amount', 20), stopLoss: str(fd, 'stopLoss', 20), idempotencyKey: str(fd, 'key', 64) });
  if (!r.ok) return err(r.error, keep(fd, ['amount', 'stopLoss']));
  revalidatePath('/social');
  redirect(`/social/copies/${r.id}`);
}

export async function stopCopyAction(fd: FormData): Promise<void> {
  const { user } = await requireUser();
  const a = asActor(user);
  const s = await social();
  const id = str(fd, 'id', 40);
  if (s) await s.stopCopy(a, id);
  revalidatePath('/social');
  redirect(`/social/copies/${encodeURIComponent(id)}`);
}

export async function createStrategyAction(_prev: SocialState, fd: FormData): Promise<SocialState> {
  const { user } = await requireUser();
  const a = asActor(user);
  const s = await social();
  if (!s) return err('unavailable');
  const r = await s.createStrategy(a, { tradingAccountId: str(fd, 'accountId', 40), name: str(fd, 'name', 60), description: str(fd, 'description', 600), commissionPct: str(fd, 'commission', 3), minInvestment: str(fd, 'minInvestment', 20) });
  if (!r.ok) return err(r.error, keep(fd, ['accountId', 'name', 'description', 'commission', 'minInvestment']));
  revalidatePath('/social');
  redirect(`/social/${r.id}`);
}

export async function closeStrategyAction(fd: FormData): Promise<void> {
  const { user } = await requireUser();
  const a = asActor(user);
  const s = await social();
  const id = str(fd, 'id', 40);
  if (s) await s.closeStrategy(a, id);
  revalidatePath('/social');
  redirect(`/social/${encodeURIComponent(id)}`);
}

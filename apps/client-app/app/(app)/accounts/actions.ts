'use server';
// Account actions. Each one checks the signed-in user itself (requireActor) and passes the user
// to the service, which only ever touches that user's own accounts.
import { revalidatePath } from 'next/cache';
import { accounts, requireActor } from '@/lib/accounts';
import { currentLocale } from '@/lib/session';
import { say } from '@/lib/words';
import { realOnly } from '@/lib/look';
import { ACCOUNT_MESSAGES } from '@helogen/accounts';
import { t } from '@helogen/ui';

export interface AccState { ok?: boolean; message?: string; code?: string; number?: string; id?: string; values?: Record<string, string> }

const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);
async function result(r: { ok: true } | { ok: false; code: string; message: string }, id: string): Promise<AccState> {
  const locale = await currentLocale();
  if (r.ok) { revalidatePath(`/accounts/${id}`); revalidatePath('/accounts'); return { ok: true, message: t(locale, 'acc.act.saved') }; }
  return { ok: false, code: r.code, message: say(locale, r.message) };
}

export async function openAccountAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  // Real-only dashboard (flag dashboard.real_only): whatever the form says, only a real account is opened here.
  const r = await (await accounts()).open(actor, {
    kind: realOnly() ? 'real' : str(fd, 'kind', 10), typeId: str(fd, 'typeId', 40), platform: str(fd, 'platform', 10), currency: str(fd, 'currency', 3),
    leverage: str(fd, 'leverage', 6), nickname: str(fd, 'nickname', 200), tradingPassword: str(fd, 'tradingPassword', 64),
    demoBalanceUnits: !realOnly() && fd.get('demoBalanceUnits') ? str(fd, 'demoBalanceUnits', 10) : undefined,
  });
  if (r.ok) { revalidatePath('/accounts'); return { ok: true, number: r.account.number, id: r.account.id }; }
  // Send the choices back (never the password) so the form keeps them after an error.
  const values = Object.fromEntries(['platform', 'currency', 'leverage', 'nickname', 'demoBalanceUnits'].map((k) => [k, str(fd, k, 60)]));
  return { ok: false, code: r.code, message: say(await currentLocale(), r.message), values };
}

export async function renameAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  return result(await (await accounts()).rename(actor, str(fd, 'id', 64), str(fd, 'nickname', 200)), str(fd, 'id', 64));
}
export async function leverageAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  return result(await (await accounts()).changeLeverage(actor, str(fd, 'id', 64), str(fd, 'leverage', 6)), str(fd, 'id', 64));
}
export async function tradingPasswordAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  return result(await (await accounts()).changeTradingPassword(actor, str(fd, 'id', 64), str(fd, 'password', 64)), str(fd, 'id', 64));
}
export async function demoBalanceAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  // No demo in the real-only dashboard: the same answer as for an account that is not found.
  if (realOnly()) return { ok: false, code: 'not_found', message: say(await currentLocale(), ACCOUNT_MESSAGES.notFound) };
  return result(await (await accounts()).setDemoBalance(actor, str(fd, 'id', 64), str(fd, 'units', 10)), str(fd, 'id', 64));
}
export async function archiveAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  return result(await (await accounts()).archive(actor, str(fd, 'id', 64)), str(fd, 'id', 64));
}
export async function reinstateAction(_prev: AccState, fd: FormData): Promise<AccState> {
  const actor = await requireActor();
  return result(await (await accounts()).reinstate(actor, str(fd, 'id', 64)), str(fd, 'id', 64));
}

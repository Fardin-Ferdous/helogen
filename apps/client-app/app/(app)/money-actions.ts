'use server';
// Money actions. Each checks the signed-in user itself; every form carries a one-time request key
// made by the server when the page was shown, so a double click or a retry has exactly one effect.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { t } from '@helogen/ui';
import { money, requireMoneyActor } from '@/lib/money';
import { currentLocale } from '@/lib/session';
import { say } from '@/lib/words';
import { formatMinor } from '@helogen/money';

export interface MoneyState { ok?: boolean; message?: string; code?: string; values?: Record<string, string> }
const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);
const keep = (fd: FormData, keys: string[]) => Object.fromEntries(keys.map((k) => [k, str(fd, k, 60)]));

async function unavailable(): Promise<MoneyState> {
  return { ok: false, message: t(await currentLocale(), 'money.needDb') };
}

export async function depositAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  if (!m) return unavailable();
  const r = await m.money.startDeposit(moneyActor, { accountId: str(fd, 'accountId', 40), amount: str(fd, 'amount', 20), method: str(fd, 'method', 40), idempotencyKey: str(fd, 'key', 100) });
  if (!r.ok) return { ok: false, code: r.code, message: say(await currentLocale(), r.message), values: keep(fd, ['accountId', 'amount', 'method']) };
  // Only our own checkout pages (MetaMask) or a provider's https page; never an arbitrary address.
  const url = r.redirectUrl && (/^\/pay\/[a-z]+\/[A-Za-z0-9_-]+$/.test(r.redirectUrl) || /^https:\/\/[a-z0-9.-]+\//i.test(r.redirectUrl)) ? r.redirectUrl : null;
  redirect(url ?? `/deposit/${r.deposit.id}`);
}

/** Bank / e-wallet transfer: the customer says they paid and gives their transaction id. Owner of the deposit only. */
export async function submitBankAction(fd: FormData): Promise<void> {
  const { user } = await requireMoneyActor();
  const m = await money();
  const ref = str(fd, 'ref', 40);
  if (!m || !/^mn_[0-9a-f]{24}$/.test(ref)) redirect('/deposit');
  const r = await m.manual.submit(user.id, ref, str(fd, 'payer', 100));
  if (r === 'not_found') redirect('/deposit');
  redirect(r === 'ok' ? `/pay/bank/${ref}` : `/pay/bank/${ref}?e=${r}`);
}

export async function cancelDepositAction(fd: FormData): Promise<void> {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  if (m) await m.money.cancelDeposit(moneyActor, str(fd, 'id', 40));
  revalidatePath(`/deposit/${str(fd, 'id', 40)}`);
}

export async function withdrawAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  if (!m) return unavailable();
  const r = await m.money.requestWithdrawal(moneyActor, { accountId: str(fd, 'accountId', 40), amount: str(fd, 'amount', 20), route: str(fd, 'route', 80), idempotencyKey: str(fd, 'key', 100), destination: str(fd, 'destination', 140), acceptFee: str(fd, 'acceptFee', 20) });
  const locale = await currentLocale();
  // Step 13: a fee is shown first; the customer confirms by sending the same form again with that fee.
  if (!r.ok && 'feeMinor' in r) {
    return { ok: false, code: r.code, message: t(locale, 'wd.feeConfirm', { fee: `${formatMinor(r.feeMinor, r.currency)} ${r.currency}`, receive: `${formatMinor(r.receiveMinor, r.currency)} ${r.currency}` }),
      values: { ...keep(fd, ['accountId', 'amount', 'route', 'destination']), acceptFee: r.feeMinor.toString() } };
  }
  if (!r.ok) return { ok: false, code: r.code, message: say(locale, r.message), values: keep(fd, ['accountId', 'amount', 'route', 'destination']) };
  revalidatePath('/withdraw');
  return { ok: true, message: t(locale, 'wd.done'), code: r.withdrawal.status };
}

export async function cancelWithdrawalAction(fd: FormData): Promise<void> {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  if (m) await m.money.cancelWithdrawal(moneyActor, str(fd, 'id', 40));
  revalidatePath('/history');
}

export async function transferAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const { moneyActor } = await requireMoneyActor();
  const m = await money();
  if (!m) return unavailable();
  const r = await m.money.transfer(moneyActor, { fromId: str(fd, 'fromId', 40), toId: str(fd, 'toId', 40), amount: str(fd, 'amount', 20), idempotencyKey: str(fd, 'key', 100) });
  const locale = await currentLocale();
  if (!r.ok) return { ok: false, code: r.code, message: say(locale, r.message), values: keep(fd, ['fromId', 'toId', 'amount']) };
  revalidatePath('/transfer');
  return { ok: true, message: t(locale, 'tr.done') };
}

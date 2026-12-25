// Helpers shared by the money pages (server only).
import { randomBytes } from 'node:crypto';
import { formatMinor, type MoneyAccount } from '@helogen/money';
import type { AccountOption } from './money-forms';

/** One-time request key for a form (makes double clicks harmless). */
export const newRequestKey = () => randomBytes(18).toString('base64url');

export function toOptions(accounts: MoneyAccount[], walletLabel: string): AccountOption[] {
  return accounts.map((a) => ({
    id: a.id, currency: a.currency, balance: formatMinor(a.balanceMinor, a.currency),
    label: a.kind === 'wallet' ? walletLabel : `${a.label}${a.number ? ` #${a.number}` : ''}`,
  }));
}

export type PageSearch = Promise<Record<string, string | string[] | undefined>>;

/**
 * ?account=<trading account id> from a link on "My accounts" pre-selects that account's money
 * account. Only an account from the user's own list (already checked on the server) is used;
 * any other value is ignored. Returns the money (ledger) account id the form uses.
 */
export async function selectedAccount(accounts: readonly { id: string; tradingAccountId: string | null }[] | null, searchParams?: PageSearch): Promise<string | undefined> {
  const raw = (await searchParams)?.account;
  const id = Array.isArray(raw) ? raw[0] : raw;
  return typeof id === 'string' && id ? accounts?.find((a) => a.tradingAccountId === id)?.id : undefined;
}

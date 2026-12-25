import { redirect } from 'next/navigation';
import { accounts, requireActor } from '@/lib/accounts';

// "Helogen Terminal" in the menu: opens the terminal on the customer's own account (a real one first, else a demo).
// No account yet: back to My accounts to open one. The account page checks ownership again.
export default async function TerminalHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<never> {
  const actor = await requireActor();
  const list = (await (await accounts()).list(actor)).filter((a) => a.status === 'active');
  const pick = list.find((a) => a.kind === 'real') ?? list[0];
  // ?symbol= (a market clicked in the dashboard) is passed on only when it is a plain symbol name.
  const s = (await searchParams).symbol;
  const sym = typeof s === 'string' && /^[A-Z0-9]{3,12}$/.test(s) ? `?symbol=${s}` : '';
  redirect(pick ? `/terminal/${encodeURIComponent(pick.id)}${sym}` : '/accounts');
}

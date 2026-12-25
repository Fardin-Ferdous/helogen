// CSV download of the signed-in user's history (same filters as the page). Spreadsheet formulas are neutralised.
import { currentUser } from '@/lib/session';
import { identity } from '@/lib/identity';
import { money, moneyAccounts } from '@/lib/money';
import { parseFilter } from '@/lib/history-filter';

export async function GET(request: Request): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return new Response('signed out', { status: 401 });
  const m = await money();
  if (!m) return new Response('unavailable', { status: 503 });
  const ids = await identity();
  const moneyActor = { user: { id: sess.user.id, emailVerifiedAt: sess.user.emailVerifiedAt, status: sess.user.status }, reauthOk: ids.hasRecentReauth(sess.session), withdrawalLockedUntil: ids.withdrawalLockedUntil(sess.user) };
  const accs = (await moneyAccounts(moneyActor, { user: sess.user, reauthOk: false })) ?? [];
  const labels = new Map(accs.map((a) => [a.id, a.kind === 'wallet' ? 'Wallet' : `${a.label}${a.number ? ` #${a.number}` : ''}`]));
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const csv = await m.money.historyCsv(moneyActor, parseFilter(q), labels);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(`﻿${csv}`, {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="helogen-history-${day}.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

'use server';
// Crypto assets page (owner's final brief, 2026-12-12): admin and finance can re-check every network and token
// contract on chain. Read-only calls to public RPCs; rate-limited; written to the audit log.
import { revalidatePath } from 'next/cache';
import { readinessCategory } from '@helogen/config';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { runSectionChecks } from '@/lib/readiness';
import type { AdminState } from './actions';

const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };
const tries = new Map<string, number[]>();
function limited(staffId: string): boolean {
  const now = Date.now();
  const mine = (tries.get(staffId) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 4) return true;
  tries.set(staffId, [...mine, now]);
  return false;
}

/** Crypto assets page: re-check every network's chain id and every token contract's symbol and decimals on chain. */
export async function recheckCryptoAssetsAction(_prev: AdminState, _fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  if (limited(staff.id)) return { ok: false, message: 'Too many check runs. Wait a minute, then try again.' };
  const r = await runSectionChecks(s, readinessCategory('wallet')!, staff.id);
  const nets = ((r?.data?.wallet_onchain as { networks?: { ok: boolean; answered: number | null; chainId: number }[] } | undefined)?.networks) ?? [];
  const bad = nets.filter((n) => !n.ok || n.answered !== n.chainId).length;
  await s.staff.audit(staff.id, 'crypto.assets_rechecked', null, { networks: nets.length, problems: bad });
  revalidatePath('/crypto-assets'); revalidatePath('/readiness'); revalidatePath('/readiness/wallet');
  return bad || !nets.length ? { ok: false, message: nets.length ? `${bad} network(s) did not confirm. See the table.` : 'The check could not run. Try again.' } : { ok: true, message: `All ${nets.length} networks and their token contracts confirmed on chain.` };
}

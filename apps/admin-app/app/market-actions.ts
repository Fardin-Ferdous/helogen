'use server';
// Markets & prices (Phase 10, step 5). Every action checks the staff member and the permission itself
// (markets.edit for symbols and limits, markets.pause for the whole-market pause); MarketConfigService checks every
// value; every change goes to the market history (same database call) and to the audit log.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { TRADE_MODES, type TradeMode } from '@helogen/market';
import { services } from '@/lib/services';
import { requireStaff } from '@/lib/session';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const FIELDS = ['symbol', 'name', 'category', 'provider', 'sourceSymbol', 'digits', 'markupPoints', 'minSpreadPoints', 'tradeMode', 'sortOrder'] as const;
const NEED_DB = 'The Admin CMS needs the database.';

export async function saveSymbolAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('markets.edit');
  const s = await services();
  if (!s) return { message: NEED_DB };
  const mode = fd.get('mode') === 'add' ? 'add' : 'edit';
  const input: Record<string, unknown> = Object.fromEntries(FIELDS.map((k) => [k, str(fd, k, 80)]));
  input.enabled = fd.get('enabled') === 'on';
  const before = mode === 'edit' ? await s.market.config.get(String(input.symbol).toUpperCase()) : null;
  const checked = s.market.config.check(input, before ?? undefined);
  if (!checked.ok) return { message: checked.message };
  // A new symbol or a new price source must answer before customers can see it.
  if (!before || before.provider !== checked.value.provider || before.sourceSymbol !== checked.value.sourceSymbol) {
    const probe = await s.market.feed.probe(checked.value.provider, checked.value.sourceSymbol);
    if (!probe.ok) return { message: probe.message };
  }
  const r = await s.market.config.save(staff.id, mode, input, str(fd, 'reason', 300));
  if (!r.ok) return { message: r.message };
  if (!r.changed) return { message: 'Nothing changed.' };
  const changes = before ? Object.fromEntries(Object.entries(r.value).filter(([k, v]) => before[k as keyof typeof before] !== v).map(([k, v]) => [k, { from: before[k as keyof typeof before], to: v }])) : { added: r.value };
  await s.staff.audit(staff.id, before ? 'market.symbol.changed' : 'market.symbol.added', r.value.symbol, { changes, reason: str(fd, 'reason', 300) || null });
  revalidatePath('/markets');
  redirect(`/markets/edit?symbol=${encodeURIComponent(r.value.symbol)}&saved=1`);
}

/** The list's quick switches: shown on/off and the trading mode of one symbol. */
export async function quickSymbolAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('markets.edit');
  const s = await services();
  if (!s) return { message: NEED_DB };
  const symbol = str(fd, 'symbol', 12).toUpperCase();
  const change: { enabled?: boolean; tradeMode?: TradeMode } = {};
  if (fd.has('enabled')) change.enabled = fd.get('enabled') === 'true';
  const mode = str(fd, 'tradeMode', 20);
  if (mode) {
    if (!(TRADE_MODES as readonly string[]).includes(mode)) return { message: 'Choose how trading works for this symbol.' };
    change.tradeMode = mode as TradeMode;
  }
  if (!Object.keys(change).length) return { message: 'Nothing changed.' };
  if (change.enabled) {
    const cur = await s.market.config.get(symbol);
    if (cur && !cur.enabled) {
      const probe = await s.market.feed.probe(cur.provider, cur.sourceSymbol);
      if (!probe.ok) return { message: probe.message };
    }
  }
  const r = await s.market.config.quick(staff.id, symbol, change);
  if (!r.ok) return { message: r.message };
  if (!r.changed) return { ok: true, message: 'Nothing changed.' };
  await s.staff.audit(staff.id, 'market.symbol.changed', symbol, { changes: change });
  revalidatePath('/markets');
  return { ok: true, message: `${symbol}: saved. Customers see it within a few seconds.` };
}

/** Pause or resume ALL trading at once. Pausing needs a reason. */
export async function tradingPauseAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('markets.pause');
  const s = await services();
  if (!s) return { message: NEED_DB };
  const pause = fd.get('pause') === 'true';
  const reason = str(fd, 'reason', 300);
  const r = await s.market.config.saveSettings(staff.id, { tradingPaused: pause, reason });
  if (!r.ok) return { message: r.message };
  if (!r.changed) return { ok: true, message: pause ? 'Trading is already paused.' : 'Trading is already open.' };
  await s.staff.audit(staff.id, pause ? 'market.trading.paused' : 'market.trading.resumed', 'market', { reason: reason || null });
  revalidatePath('/markets');
  return { ok: true, message: pause ? 'All trading is paused. Customers see it within a few seconds.' : 'Trading is open again.' };
}

/** Price safety limits for the whole market: delay limit and jump limit. */
export async function marketLimitsAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('markets.edit');
  const s = await services();
  if (!s) return { message: NEED_DB };
  const cur = (await s.market.config.state()).settings;
  const r = await s.market.config.saveSettings(staff.id, { tradingPaused: cur.tradingPaused, reason: cur.pauseReason ?? undefined, staleAfterMs: str(fd, 'staleAfterMs', 10), maxJumpBp: str(fd, 'maxJumpBp', 10) });
  if (!r.ok) return { message: r.message };
  if (!r.changed) return { ok: true, message: 'Nothing changed.' };
  await s.staff.audit(staff.id, 'market.limits.changed', 'market', { staleAfterMs: str(fd, 'staleAfterMs', 10), maxJumpBp: str(fd, 'maxJumpBp', 10) });
  revalidatePath('/markets');
  return { ok: true, message: 'Saved.' };
}

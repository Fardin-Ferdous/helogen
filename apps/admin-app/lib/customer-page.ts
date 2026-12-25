// The customer page as one control centre (owner, 2026-12-15): sign-in and safety, trading accounts, open trades,
// copy trading, support tickets and the requests about this customer. Read only; every change goes through the
// approval engine. Personal data (network addresses) is masked unless the viewer may see it. Each part loads on its
// own, so one failing part shows as "could not load" instead of breaking the page.
import 'server-only';
import { can, type Staff } from '@helogen/staff';
import type { CustomerSignInState } from '@helogen/identity';
import type { Services } from './services';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const date = (v: unknown) => new Date(String(v));

/** 203.0.113.7 → 203.0.x.x; 2001:db8:1:2::5 → 2001:db8:… (enough to tell networks apart, not to find a person). */
export function maskIp(ip: string | null): string | null {
  if (!ip) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  const parts = ip.split(':').filter(Boolean);
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}:…` : 'hidden';
}

export const LOGIN_RESULT: Record<string, string> = {
  success: 'Signed in', mfa_passed: '2-step passed', bad_password: 'Wrong password', mfa_failed: 'Wrong 2-step code',
  locked: 'Refused: locked', rate_limited: 'Too many tries',
};

export interface ControlAccount {
  id: string; number: string; kind: 'real' | 'demo'; typeName: string; currency: string; leverage: number; leverageOptions: number[];
  balanceMinor: bigint; status: 'active' | 'archived'; archiveBlocked: string | null; openTrades: number;
}
export interface CustomerControl {
  signIn: CustomerSignInState | null;
  logins: { at: Date; result: string; ip: string | null }[];
  accounts: ControlAccount[];
  trades: { id: string; ticket: string; symbol: string; side: string; lots: string; account: string; openedAt: Date }[];
  strategies: { id: string; name: string; status: string; investors: number; account: string }[];
  copies: { strategy: string; status: string; investedMinor: bigint; currency: string; startedAt: Date }[];
  tickets: { id: string; number: string; channel: string; category: string; status: string; updatedAt: Date }[];
  requests: { id: string; action: string; target: string | null; summary: string; status: string; createdAt: Date; result: Record<string, unknown> | null }[];
  /** Parts that could not be read (the page says so: the "partial" state). */
  failed: string[];
}

export async function customerControl(s: Services, staff: Staff, userId: string): Promise<CustomerControl | null> {
  if (!UUID.test(userId)) return null;
  const personal = can(staff, 'customers.personal');
  const parts = {
    signIn: () => s.security.state(userId),
    logins: async () => (await s.query(`SELECT at, result, host(ip) AS ip FROM login_events WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT 10`, [userId]))
      .map((r) => ({ at: date(r.at), result: String(r.result), ip: r.ip ? (personal ? String(r.ip) : maskIp(String(r.ip))) : null })),
    accounts: async () => {
      const rows = await s.query(`SELECT t.id, (SELECT count(*) FROM positions p WHERE p.trading_account_id = t.id AND p.status = 'open') AS open
        FROM trading_accounts t WHERE t.user_id = $1 ORDER BY t.status, t.kind DESC, t.created_at LIMIT 40`, [userId]);
      const views = await Promise.all(rows.map(async (r) => ({ v: await s.accounts.staffView(userId, String(r.id)), open: Number(r.open) })));
      return views.flatMap(({ v, open }) => (v ? [{ id: v.id, number: v.number, kind: v.kind, typeName: v.type.name, currency: v.currency, leverage: v.leverage, leverageOptions: v.leverageOptions,
        balanceMinor: v.balanceMinor, status: v.status, archiveBlocked: v.archiveBlocked, openTrades: open } satisfies ControlAccount] : []));
    },
    trades: async () => (await s.query(`SELECT p.id, p.ticket, p.symbol, p.side, p.volume_centilots, p.opened_at, t.number FROM positions p JOIN trading_accounts t ON t.id = p.trading_account_id
        WHERE p.user_id = $1 AND p.status = 'open' ORDER BY p.opened_at DESC LIMIT 50`, [userId]))
      .map((r) => ({ id: String(r.id), ticket: String(r.ticket), symbol: String(r.symbol), side: String(r.side), lots: (Number(r.volume_centilots) / 100).toFixed(2), account: String(r.number), openedAt: date(r.opened_at) })),
    strategies: async () => (await s.query(`SELECT st.id, st.name, st.status, t.number, (SELECT count(*) FROM investments i WHERE i.strategy_id = st.id AND i.status = 'active') AS investors
        FROM strategies st JOIN trading_accounts t ON t.id = st.trading_account_id WHERE st.user_id = $1 ORDER BY st.status, st.created_at DESC LIMIT 20`, [userId]))
      .map((r) => ({ id: String(r.id), name: String(r.name), status: String(r.status), investors: Number(r.investors), account: String(r.number) })),
    copies: async () => (await s.query(`SELECT st.name, i.status, i.invested_minor, i.currency, i.started_at FROM investments i JOIN strategies st ON st.id = i.strategy_id
        WHERE i.user_id = $1 ORDER BY i.status, i.started_at DESC LIMIT 20`, [userId]))
      .map((r) => ({ strategy: String(r.name), status: String(r.status), investedMinor: BigInt(String(r.invested_minor)), currency: String(r.currency).trim(), startedAt: date(r.started_at) })),
    tickets: async () => (can(staff, 'support.tickets') ? (await s.query(`SELECT id, number, channel, category, status, updated_at FROM tickets WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 10`, [userId]))
      .map((r) => ({ id: String(r.id), number: String(r.number), channel: String(r.channel), category: String(r.category), status: String(r.status), updatedAt: date(r.updated_at) })) : []),
    requests: async () => (await s.query(`SELECT id, payload, status, created_at, expires_at, result FROM approval_requests
        WHERE kind = 'customer_control' AND payload->>'customerId' = $1 ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 10`, [userId]))
      .map((r) => {
        const p = (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>;
        const expired = r.status === 'pending' && date(r.expires_at) < new Date();
        const target = p.accountId ?? p.strategyId;
        return { id: String(r.id), action: String(p.action ?? ''), target: typeof target === 'string' ? target : null, summary: String(p.summary ?? ''), status: expired ? 'expired' : String(r.status), createdAt: date(r.created_at),
          result: r.result ? ((typeof r.result === 'string' ? JSON.parse(r.result) : r.result) as Record<string, unknown>) : null };
      }),
  };
  const keys = Object.keys(parts) as (keyof typeof parts)[];
  const settled = await Promise.allSettled(keys.map((k) => parts[k]()));
  const out = { failed: [] as string[] } as unknown as Record<string, unknown> & { failed: string[] };
  settled.forEach((r, i) => {
    const k = keys[i]!;
    if (r.status === 'fulfilled') out[k] = r.value;
    else { out[k] = k === 'signIn' ? null : []; out.failed.push(k); console.warn(`[customer page] ${k} could not be read`); }
  });
  return out as unknown as CustomerControl;
}

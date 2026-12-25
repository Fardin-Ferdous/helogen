/**
 * The one MoneyService for this server process. Needs PostgreSQL: there is no memory ledger on
 * purpose. Real providers only: MetaMask (on-chain, to the company address set in the Admin CMS) and manual bank /
 * e-wallet transfers (providers set in the Admin CMS, approved by staff). A card provider plugs in when its account exists.
 */
import { createHmac } from 'node:crypto';
import { MoneyService, LedgerRepo, OnchainProvider, ManualProvider, PaymentSettingsRepo, MAINNET_CONFIG, PAYOUT_CHANNELS, OFFLINE_CHANNELS, type MoneyActor, type PaymentProvider, type OnchainConfig, type PayoutChannel } from '@helogen/money';
import type { TradingAccountInfo } from '@helogen/money';
import { env } from './env';
import { deps } from './deps';
import { identity } from './identity';
import { accounts, requireActorSession } from './accounts';
import { controls } from './controls';
import { kyc } from './kyc';
import { KYC_CONFIG } from '@helogen/kyc';
import { trading, systemAccount } from './trading';

const g = globalThis as typeof globalThis & { __helogenMoney3?: Promise<{ money: MoneyService; onchain: OnchainProvider | null; manual: ManualProvider } | null> };

export function money() {
  return (g.__helogenMoney3 ??= (async () => {
    const d = await deps();
    if (!d.query) return null;
    const providers: PaymentProvider[] = [];
    const c = controls();
    // MetaMask deposits: to the company's public address from the Admin CMS (two-person change), read every 15 s.
    // No address = no MetaMask methods. The admin flag turns the methods on and off.
    const settings = new PaymentSettingsRepo(d.query);
    let address: string | null = null;
    let addressAt = -Infinity;
    let loading = false;
    const readAddress = () => {
      if (!loading && Date.now() - addressAt > 15_000) {
        loading = true;
        settings.depositAddress().then((a) => { address = a?.address ?? null; addressAt = Date.now(); }).catch(() => undefined).finally(() => { loading = false; });
      }
      return address;
    };
    try { address = (await settings.depositAddress())?.address ?? null; addressAt = Date.now(); } catch { /* read again on the next call */ }
    let onchain: OnchainProvider | null = null;
    if (env.FIELD_KEYS) {
      const config: OnchainConfig = env.CRYPTO_NETWORKS_JSON ? (JSON.parse(env.CRYPTO_NETWORKS_JSON) as OnchainConfig) : MAINNET_CONFIG;
      onchain = new OnchainProvider({
        query: d.query, config, companyAddress: readAddress,
        // Keyed hash of paying wallets (fraud checks); key derived from the field keys, never stored.
        secret: createHmac('sha256', env.FIELD_KEYS).update('onchain-payer-v1').digest('hex'),
        enabled: () => c.flags.isOn('deposits.metamask'), production: env.NODE_ENV === 'production',
      });
      providers.push(onchain);
    }
    // Bank / e-wallet transfers: providers from the Admin CMS; staff approve each one (above 1,000.00 an admin must approve).
    const manual = new ManualProvider({ query: d.query, enabled: () => c.flags.isOn('deposits.manual'), secondApprovalAboveMinor: { USD: 100_000n, EUR: 100_000n, GBP: 100_000n } });
    await manual.refresh();
    providers.push(manual);
    // Verification limits and AML rules (Phase 5). Without the KYC service money refuses nothing extra,
    // so in production the app must have it: no KYC there means no money service at all.
    const k = await kyc();
    if (!k && env.NODE_ENV === 'production') return null;
    const svc = new MoneyService({
      compliance: k?.kyc,
      repo: new LedgerRepo(d.query),
      providers,
      controls: { paused: (key) => c.paused(key), flag: (key, ctx) => c.flags.isOn(key, ctx) },
      approvalLimitMinor: { USD: 100_000n, EUR: 100_000n, GBP: 100_000n },
      // Payouts (Step 11): the payout worker pays approved withdrawals. Only sandbox payout providers exist yet, so
      // off the production site every channel is open and in production none (no withdrawal routes until a real
      // provider is connected). The customer's "Pay to" is sealed for that customer only.
      payouts: {
        channels: (): readonly PayoutChannel[] => (!c.flags.isOn('withdrawals.payouts') ? []
          : env.NODE_ENV !== 'production' ? PAYOUT_CHANNELS
          // Step 15: in production staff pay by hand (never cards) once the owner turns this flag on.
          : c.flags.isOn('withdrawals.offline_payouts') ? OFFLINE_CHANNELS : []),
        seal: (destination, userId) => d.cipher.encrypt(destination, `wd-dest:${userId}`),
      },
      // Withdrawal limits (Step 12) count every currency in USD at the verification rates (rounded up).
      limitRatesMicroUsd: KYC_CONFIG.LIMIT_RATES_MICRO_USD,
      // Free margin (Step 14): open trades valued at live prices; only free margin may leave a trading account.
      openTrades: async (userId, tradingAccountId) => {
        const [t, a] = await Promise.all([trading(), systemAccount(tradingAccountId)]);
        if (!t || !a || a.userId !== userId || a.kind !== 'real') return null;
        return t.openValue(a);
      },
    });
    return { money: svc, onchain, manual };
  })());
}

/** Signed-in user as a money actor (with step-up state and the 24 h security lock). */
export async function requireMoneyActor() {
  const { user, session, actor } = await requireActorSession();
  const ids = await identity();
  const moneyActor: MoneyActor = {
    user: { id: user.id, emailVerifiedAt: user.emailVerifiedAt, status: user.status, country: user.country },
    reauthOk: ids.hasRecentReauth(session),
    withdrawalLockedUntil: ids.withdrawalLockedUntil(user),
  };
  return { user, session, actor, moneyActor };
}

/** The customer's money accounts (wallet + real trading accounts) with balances. */
export async function moneyAccounts(moneyActor: MoneyActor, accountsActor: Parameters<Awaited<ReturnType<typeof accounts>>['list']>[0]) {
  const m = await money();
  if (!m) return null;
  const list = await (await accounts()).list(accountsActor);
  const trading: TradingAccountInfo[] = list.filter((a) => a.kind === 'real' && a.status === 'active')
    .map((a) => ({ id: a.id, number: a.number, currency: a.currency, status: a.status, nickname: a.nickname, typeName: a.type.name }));
  return m.money.accounts(moneyActor, trading);
}

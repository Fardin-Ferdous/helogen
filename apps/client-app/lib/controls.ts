// Feature flags and emergency stop switches for this server process.
// Switches are turned on and off in the admin app with a two-person approval and stored in the database
// (table kill_switches); this site reads them, caching for 5 seconds. If the database cannot be read,
// money movements count as paused (fail safe).
import { FlagRegistry } from '@helogen/flags';
import { deps } from './deps';
import { traderOverride } from './trader-overrides';

const CACHE_MS = 5_000;
type Key = 'pause_withdrawals' | 'pause_deposits' | 'pause_transfers' | 'read_only_mode' | 'pause_copy_trading';
const g = globalThis as typeof globalThis & { __helogenControls11?: { flags: FlagRegistry; cache: { at: number; on: Set<string> } | null } };

function state() {
  if (!g.__helogenControls11) {
    const flags = new FlagRegistry();
    flags.register({ key: 'transfer.to_other_clients', description: 'Send money to another client', defaultOn: false });
    // Owner 2026-12-13: no separate email confirmation (sign-in proves it). On = withdrawals need a confirmed email again.
    flags.register({ key: 'money.require_verified_email', description: 'Withdrawals need a confirmed email (off: sign-in is enough)', defaultOn: false });
    // Phase 10 step 5: live prices from the Admin CMS market settings. Off = the old Phase 3 practice feed.
    flags.register({ key: 'markets.live_prices', description: 'Live prices (Binance) with Admin CMS markup and trading switches', defaultOn: true });
    // Phase 10 step 6: Helogen web terminal. Real-account trading turned ON by the owner on 2026-12-08
    // (HELOGEN_REAL_TRADING=off in .env, or setting this default back to false, turns it off). Real accounts always
    // need the NID approved as well.
    flags.register({ key: 'trading.web', description: 'Helogen web terminal: trade on demo accounts (and real ones when trading.real is on)', defaultOn: true });
    flags.register({ key: 'trading.real', description: 'Helogen web terminal: trade on real accounts (internal execution at server prices)', defaultOn: true });
    // Pending orders (Buy/Sell Limit and Stop) in Helogen Trade. Off: no new pending orders (waiting ones can still be cancelled).
    flags.register({ key: 'trading.pending', description: 'Helogen Trade: pending orders (Buy/Sell Limit and Stop)', defaultOn: true });
    // Platform brief Step 4: trading hours and holidays from the Admin CMS. Off = every market open whenever it has a price.
    // Platform brief Step 5: swap at the daily rollover. Off = the web server charges none (set rates to 0 in the Admin CMS to stop it everywhere).
    flags.register({ key: 'trading.swaps', description: 'Helogen Trade: swap (overnight fee) at the 22:00 UTC rollover', defaultOn: true });
    flags.register({ key: 'trading.sessions', description: 'Helogen Trade: trading hours and market holidays (Admin CMS)', defaultOn: true });
    // Phase 10 step 7: MetaMask deposits. Nothing shows until the company's public wallet address is set in the Admin
    // CMS (Deposit wallet, two-person change); this flag can switch the methods off again at once.
    flags.register({ key: 'deposits.metamask', description: 'MetaMask deposits (needs the deposit wallet set in the Admin CMS; real networks only)', defaultOn: true });
    // Bank / e-wallet transfer deposits (owner, 2026-12-08): providers from the Admin CMS, approved by staff.
    flags.register({ key: 'deposits.manual', description: 'Bank and e-wallet transfer deposits (providers set in the Admin CMS, staff approve each one)', defaultOn: true });
    // MetaMask wallet page (connect, live balances, send and receive). On real networks (owner's decision, 2026-12-08).
    flags.register({ key: 'wallet.metamask', description: 'MetaMask wallet page: connect, balances, send and receive (real networks)', defaultOn: true });
    // Platform brief Step 11: withdrawals paid by payout providers (bank, card, bKash, Nagad, crypto). Sandbox ones only off production.
    flags.register({ key: 'withdrawals.payouts', description: 'Withdrawals paid through payout providers (bank, card, bKash, Nagad, crypto)', defaultOn: true });
    // Platform brief Step 15: on the production site (no payout provider yet), offer bank, bKash, Nagad and crypto
    // withdrawals that staff pay by hand in batches. Off until the owner turns it on.
    flags.register({ key: 'withdrawals.offline_payouts', description: 'Production: bank, bKash, Nagad and crypto withdrawals paid by hand by staff (Pay by hand page)', defaultOn: false });
    // Platform brief Step 21: partner tracking links (/r/<code>), banners and ad texts.
    flags.register({ key: 'partners.marketing', description: 'Partner marketing: tracking links, banners and ad texts', defaultOn: true });
    // Staff-panel trader settings win over the code default, only for the keys TRADER_FEATURES lists.
    const base = flags.isOn.bind(flags);
    flags.isOn = (key, ctx) => traderOverride(key) ?? base(key, ctx);
    g.__helogenControls11 = { flags, cache: null };
  }
  return g.__helogenControls11;
}

async function engaged(): Promise<Set<string> | null> {
  const s = state();
  if (s.cache && Date.now() - s.cache.at < CACHE_MS) return s.cache.on;
  const d = await deps();
  if (!d.query) return new Set(); // memory mode (no database): nothing to read
  try {
    const rows = await d.query(`SELECT key FROM kill_switches WHERE engaged AND engaged_until > now()`, []);
    s.cache = { at: Date.now(), on: new Set(rows.map((r) => String(r.key))) };
    return s.cache.on;
  } catch {
    return null;
  }
}

export function controls() {
  const s = state();
  return {
    flags: s.flags,
    /** True when the switch is on — or when it cannot be checked (fail safe). */
    async paused(key: Key): Promise<boolean> {
      const on = await engaged();
      return on === null ? true : on.has(key);
    },
  };
}

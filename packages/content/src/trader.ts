/**
 * Trader section settings published from the staff panel (owner, 2026-12-13: "staff panel theke jeno ami totally
 * dynamic vabe amar trader section edit korte pari"). Two parts:
 *  - features: turn a trader-dashboard feature on or off (Markets list, demo accounts, profile photo, MetaMask,
 *    background, email rule…). Only the keys listed here can be set; money-critical switches (real trading,
 *    client-to-client transfers, web trading) stay developer-controlled and are NOT in this list (a test guards it).
 *  - methods: what the Deposit and Withdrawal cards say for each method (name, processing time, fee text, shown
 *    limits), their order, and hiding a card. Cards only describe; the real amount checks stay in the money service.
 * Pure and tested. Empty config = the shipped trader section exactly.
 */
import { cleanText } from './menus.ts';

export interface TraderFeature { key: string; label: string; group: 'Site' | 'Look' | 'Dashboard' | 'Accounts' | 'Markets' | 'Payments' | 'Trading' | 'Terminal' | 'Partners'; help: string }
export const TRADER_FEATURES: readonly TraderFeature[] = [
  { key: 'site.home_page', group: 'Site', label: 'Home page', help: 'Public home page for visitors. Off: the site opens at Open an account.' },
  { key: 'home.story', group: 'Site', label: 'Home page story', help: 'Home page as a scroll story with the 3D hero.' },
  { key: 'home.live_markets', group: 'Site', label: 'Live markets on home page', help: 'Candle chart and market cards with live prices.' },
  { key: 'home.smooth_scroll', group: 'Site', label: 'Smooth scrolling', help: 'Eased mouse-wheel scrolling on the home page.' },
  { key: 'auth.split_card', group: 'Site', label: 'Split sign-in card', help: 'Sign-in and Open an account: green panel with the logo, white form.' },
  { key: 'auth.trade_animation_2', group: 'Site', label: 'Candle animation', help: 'Sign-in card: candles build one by one. Off: the drawn price line.' },
  { key: 'site.fast_nav', group: 'Site', label: 'Fast page changes', help: 'Pages change without a full reload.' },
  { key: 'dashboard.slate_look', group: 'Look', label: 'Slate and green look', help: 'Dark slate panels, green buttons, simple side menu. Off: black-and-gold.' },
  { key: 'dashboard.pro_look', group: 'Look', label: 'Black-and-gold look', help: 'One calm black-and-gold look across the trader dashboard.' },
  { key: 'dashboard.soft_glow', group: 'Look', label: 'Soft gold glow', help: 'Soft yellow light and fine grain on the background.' },
  { key: 'dashboard.space', group: 'Look', label: 'Space background', help: 'Star sky behind the app and the planet header.' },
  { key: 'dashboard.stars', group: 'Look', label: 'Stars', help: 'Star sky on the background.' },
  { key: 'dashboard.earth', group: 'Look', label: 'Gold Earth', help: 'Earth of gold dots on the background.' },
  { key: 'dashboard.still_sky', group: 'Look', label: 'Still background', help: 'No moving sky or flying coins.' },
  { key: 'fx.coin_drift', group: 'Look', label: 'Flying coins', help: '3D coins drifting in the background.' },
  { key: 'shell.top_links', group: 'Look', label: 'Top menu links', help: 'Main pages across the top bar on wide screens.' },
  { key: 'dashboard.home', group: 'Dashboard', label: 'Dashboard page', help: 'Dashboard in the menu, opened after sign-in. Off: My accounts.' },
  { key: 'dashboard.portfolio', group: 'Dashboard', label: 'Portfolio', help: 'Balance, Deposit, Transfer, Trade, Withdrawal and the list of balances.' },
  { key: 'dashboard.last_tx', group: 'Dashboard', label: 'Last transactions', help: 'The newest deposits, withdrawals and transfers with their status.' },
  { key: 'dashboard.account_cards', group: 'Dashboard', label: 'Trading account cards', help: 'Account cards with Real/Demo, platform and Deposit.' },
  { key: 'dashboard.real_only', group: 'Accounts', label: 'Real accounts only', help: 'On: no demo accounts, Real/Demo tabs or demo balance.' },
  { key: 'profile.photo', group: 'Accounts', label: 'Profile photo', help: 'Round profile photo on My accounts.' },
  { key: 'accounts.copies', group: 'Accounts', label: 'My copies tab', help: 'Copy-trading investments next to Real and Demo.' },
  { key: 'settings.security', group: 'Accounts', label: 'Security on Settings', help: 'Login details, 2-step, log out other devices, close account.' },
  { key: 'accounts.trade', group: 'Accounts', label: 'Trade button', help: 'Trade button, terminal chooser and web terminal.' },
  { key: 'markets.page', group: 'Markets', label: 'Markets page', help: 'The Markets page and its menu entry.' },
  { key: 'markets.trade_list', group: 'Markets', label: 'Trading list', help: 'Markets as a list with tabs, search and day chart.' },
  { key: 'markets.live_prices', group: 'Markets', label: 'Live prices', help: 'Live prices with your markup. Off: no live prices.' },
  { key: 'wallet.metamask', group: 'Payments', label: 'MetaMask wallet', help: 'MetaMask button, panel, page and menu entry.' },
  { key: 'money.require_verified_email', group: 'Payments', label: 'Email check for withdrawals', help: 'On: withdrawals need a confirmed email.' },
  { key: 'deposits.manual', group: 'Payments', label: 'Bank and e-wallet deposits', help: 'Transfer deposits. Staff check each one before the money counts.' },
  { key: 'deposits.metamask', group: 'Payments', label: 'MetaMask deposits', help: 'Crypto deposits from MetaMask. Needs the company deposit address.' },
  { key: 'terminal.alerts', group: 'Terminal', label: 'Price alerts', help: 'Alerts in the terminal: clock button, alert lines, a note when hit.' },
  { key: 'terminal.calendar', group: 'Terminal', label: 'Economic calendar', help: 'Calendar panel and event marks on the chart.' },
  { key: 'terminal.replay', group: 'Terminal', label: 'Bar replay', help: 'Play the chart history back bar by bar.' },
  { key: 'terminal.screenshot', group: 'Terminal', label: 'Chart picture', help: 'Camera button: save the chart as a picture.' },
  { key: 'terminal.layouts', group: 'Terminal', label: 'Saved layouts', help: 'Save / Open layout on the server; pins follow the customer.' },
  { key: 'terminal.multi_chart', group: 'Terminal', label: 'Multi-chart', help: 'Grid button: 1 to 16 charts with sync.' },
  { key: 'terminal.share', group: 'Terminal', label: 'Share chart by link', help: 'Camera menu: copy link, open in new tab, share on X.' },
  { key: 'terminal.light_theme', group: 'Terminal', label: 'Light theme switch', help: 'Moon button: switch the terminal to light.' },
  { key: 'terminal.sessions', group: 'Terminal', label: 'Market hours on chart', help: 'Red shading while closed, status bars on tabs.' },
  { key: 'terminal.compare', group: 'Terminal', label: 'Compare symbol', help: 'Plus button on the chart: draw other markets over it.' },
  { key: 'terminal.scripts', group: 'Terminal', label: 'Script editor', help: '{ } button: write Helogen Script and add it to the chart.' },
  { key: 'terminal.signals', group: 'Terminal', label: 'Signals on chart', help: 'Analyst entry, target and stop lines (Settings).' },
  { key: 'terminal.drawings', group: 'Terminal', label: 'Drawing tools', help: 'Left toolbar: lines, Fib, Gann, shapes, notes, positions.' },
  { key: 'terminal.indicators', group: 'Terminal', label: 'Indicators', help: 'Indicators window: 23 built-in studies, favorites, settings.' },
  { key: 'terminal.quick_trade', group: 'Terminal', label: 'Toolbar Sell / Buy', help: 'Sell, spread and Buy buttons on the chart toolbar.' },
  { key: 'terminal.top_up', group: 'Terminal', label: 'Top Up from wallet', help: 'Balance panel: move money from the wallet to a real account.' },
  { key: 'trading.pending', group: 'Trading', label: 'Pending orders', help: 'Buy/Sell Limit and Stop orders in the terminal.' },
  { key: 'trading.swaps', group: 'Trading', label: 'Swaps', help: 'Overnight fee at the 22:00 UTC rollover.' },
  { key: 'trading.sessions', group: 'Trading', label: 'Trading hours', help: 'Markets close outside their hours and on holidays.' },
  { key: 'partners.marketing', group: 'Partners', label: 'Partner materials', help: 'Banners and links for partners.' },
];
/** Never settable here: money-critical, developer-controlled. */
export const TRADER_LOCKED = ['trading.real', 'trading.web', 'transfer.to_other_clients', 'site.dynamic_config'] as const;

/** Deposit and Withdrawal card ids (the client catalog must use the same ids; a test checks it). */
export const TRADER_METHODS = [
  { id: 'usdt_bep20', name: 'Tether (USDT BEP20)' }, { id: 'bkash', name: 'bKash' }, { id: 'bnb', name: 'BNB (BNB)' },
  { id: 'binancepay', name: 'BinancePay' }, { id: 'btc', name: 'Bitcoin (BTC)' }, { id: 'eth', name: 'Ethereum (ETH)' },
  { id: 'nagad', name: 'Nagad' }, { id: 'neteller', name: 'Neteller' }, { id: 'skrill', name: 'Skrill' }, { id: 'trx', name: 'TRON (TRX)' },
  { id: 'usdt_erc20', name: 'Tether (USDT ERC20)' }, { id: 'usdt_trc20', name: 'Tether (USDT TRC20)' },
  { id: 'usdc_bep20', name: 'USD Coin (USDC BEP20)' }, { id: 'usdc_erc20', name: 'USD Coin (USDC ERC20)' },
] as const;

export interface MethodEdit { hidden?: boolean; order?: number; name?: string; time?: string; fee?: string; min?: number; max?: number }
export interface TraderConfig { features: Record<string, boolean>; methods: Record<string, MethodEdit> }
export const EMPTY_TRADER: TraderConfig = { features: {}, methods: {} };

const MAX_USD = 10_000_000;
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function checkTrader(raw: unknown): { ok: true; config: TraderConfig } | { ok: false; errors: Record<string, string> } {
  if (!obj(raw)) return { ok: false, errors: { form: 'The trader settings are not in the expected form.' } };
  const errors: Record<string, string> = Object.create(null);
  const features: Record<string, boolean> = Object.create(null);
  const known = new Set(TRADER_FEATURES.map((f) => f.key));
  for (const [k, v] of Object.entries(obj(raw.features) ? raw.features : {})) {
    if (!known.has(k)) { errors[`f:${k}`] = 'This feature cannot be changed here.'; continue; }
    if (typeof v !== 'boolean') { errors[`f:${k}`] = 'Choose on or off.'; continue; }
    features[k] = v;
  }
  const methods: Record<string, MethodEdit> = Object.create(null);
  const ids = new Set<string>(TRADER_METHODS.map((m) => m.id));
  for (const [id, v] of Object.entries(obj(raw.methods) ? raw.methods : {})) {
    if (!ids.has(id) || !obj(v)) { errors[`m:${id}`] = 'This payment method does not exist.'; continue; }
    const e: MethodEdit = {};
    if (v.hidden === true) e.hidden = true;
    if (v.order !== undefined) { if (Number.isInteger(v.order) && (v.order as number) >= 0 && (v.order as number) <= 999) e.order = v.order as number; else errors[`m:${id}:order`] = 'Order is a whole number from 0 to 999.'; }
    for (const [k, max] of [['name', 40], ['time', 40], ['fee', 20]] as const) {
      if (v[k] === undefined || v[k] === '') continue;
      const c = cleanText(v[k], max);
      if (c) e[k] = c; else errors[`m:${id}:${k}`] = `Plain text, up to ${max} characters.`;
    }
    for (const k of ['min', 'max'] as const) {
      if (v[k] === undefined) continue;
      if (Number.isInteger(v[k]) && (v[k] as number) >= 0 && (v[k] as number) <= MAX_USD) e[k] = v[k] as number;
      else errors[`m:${id}:${k}`] = `A whole number of USD from 0 to ${MAX_USD.toLocaleString('en-US')}.`;
    }
    if (e.min !== undefined && e.max !== undefined && e.min > e.max) errors[`m:${id}:max`] = 'The highest limit must be at least the lowest.';
    if (Object.keys(e).length) methods[id] = e;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, config: { features: { ...features }, methods: { ...methods } } };
}

/** A catalog with the published edits applied: hidden cards removed, texts and shown limits replaced, reordered. */
export function applyMethods<T extends { id: string; name: string; time: string; feePct: string; minUsd: number; maxUsd: number }>(list: readonly T[], cfg: TraderConfig | null | undefined): T[] {
  if (!cfg) return [...list];
  const m = cfg.methods;
  return list.map((x, i) => ({ x, i, e: m[x.id] })).filter(({ e }) => !e?.hidden)
    .sort((a, b) => (a.e?.order ?? 1000 + a.i) - (b.e?.order ?? 1000 + b.i))
    .map(({ x, e }) => (e ? { ...x, name: e.name ?? x.name, time: e.time ?? x.time, feePct: e.fee ?? x.feePct, minUsd: e.min ?? x.minUsd, maxUsd: e.max ?? x.maxUsd } : x));
}

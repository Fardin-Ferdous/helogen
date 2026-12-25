// Flags for the Helogen Trader look (CLAUDE.md rule 17: new features ship behind a flag).
// site.home_page — public home page at "/" for signed-out visitors. OFF (owner, 2026-12-15): "/" sends them to Open an
//   account. Nothing was deleted: turn it on to bring the home page back.
// auth.split_card — sign-in and Open an account as one split card: green gradient panel with the white logo on one
//   side, the form on white on the other (owner, 2026-12-15). Off = the earlier dark sign-in page.
// auth.trade_animation_2 — the chart on that green panel: on = Trade animation 2 (candles build one by one), off =
//   Trade animation 1 (the drawn price line the owner approved first, kept as is).
// site.fast_nav — internal links change the page without a full reload, so the layout and 3D scene stay. Off = normal links.
// dashboard.space — deep-space signed-in area: star sky behind the app and the planet header on My accounts. Off = plain header.
// markets.page — Markets page (/markets): overview cards, market tabs, search, price table; in the menu. Off = 404, no link.
// shell.top_links — main pages across the top bar on wide screens (exchange-style top menu). OFF by default (owner: the
//   side menu already has them). Off = page name only.
// home.story — the home page as a scroll story (pinned hero with the 3D crest, sections that blur in, phone section). Off = the earlier home page.
// home.smooth_scroll — mouse-wheel scrolling on the home page glides (eased) instead of jumping. Off = normal wheel.
// fx.coin_drift — 3D coins (BTC, ETH, USDT…) drifting slowly through the background of the home, sign-in and signed-in pages. Off = none.
// site.dynamic_config — the look, menu, home sections, contact details and announcements published in the staff panel. Off = shipped look.
// home.live_markets — live market view on the home page ("Trade without limits": candlestick chart for forex, crypto,
//   metals, energy and US stocks; SiftingIO and Binance data) and the market cards. Off = the earlier picture cards.
// dashboard.real_only — the trader dashboard shows and opens real accounts only. OFF by default: the owner asked for it
//   on 2026-12-13 and then asked for demo back the same day. On = no Real/Demo tabs, demo accounts or demo balance.
// profile.photo — the customer's own round photo on My accounts, uploaded from Edit profile (owner, 2026-12-13).
// accounts.copies — a My copies tab next to Real and Demo on My accounts (owner, 2026-12-13).
// dashboard.pro_look — one calm black-and-gold look across the trader dashboard (owner, 2026-12-13: "nijer moton
//   vebe ekta UI deo"): warm-black ground with one soft gold light, quiet cards, gold-toned notices. Off = soft_glow.
// dashboard.soft_glow — soft yellow light at the edges of the black ground plus a fine smooth grain (owner,
//   2026-12-13, from his sample). Off = the plain dark ground.
// dashboard.stars — the star sky behind the trader dashboard. OFF (owner, 2026-12-13): plain dark ground only.
// dashboard.earth — the Earth of gold dots behind the trader dashboard. OFF (owner, 2026-12-13): only the still sky.
// dashboard.still_sky — signed-in dashboard background is still (owner, 2026-12-13): no flying coins, a still
//   yellowish star sky and a still Earth. Off = moving sky, turning Earth and coins (fx.coin_drift).
// accounts.trade — Trade button, terminal chooser and /terminal/<id> on "My accounts". Off = no Trade button, /terminal is 404.
// dashboard.slate_look — the trader dashboard in dark slate with a green accent and a simple side menu (owner,
//   2026-12-14, from his screenshot). Replaces the black-and-gold look and its backgrounds while on.
// dashboard.home — the Dashboard page (/dashboard): Portfolio, Last transactions, Trading accounts; first menu entry
//   and the page after sign-in. Off = /dashboard is 404 and sign-in opens My accounts as before.
// dashboard.portfolio / dashboard.last_tx / dashboard.account_cards — the three blocks of the Dashboard page.
import { FlagRegistry, type FlagDefinition } from '@helogen/flags';
import { traderOverride } from './trader-overrides';

const DEFS: FlagDefinition[] = [
  { key: 'site.home_page', description: 'Public home page for signed-out visitors (OFF by owner 2026-12-15: the site starts at Open an account; turn on to bring the home page back)', defaultOn: false },
  { key: 'auth.split_card', description: 'Sign-in and Open an account as one split card: green gradient panel with the logo, white form (owner 2026-12-15)', defaultOn: true },
  { key: 'auth.trade_animation_2', description: 'Sign-in card: Trade animation 2 (candles build one by one, average line, price line). Off = Trade animation 1, the drawn price line (owner 2026-12-15: OFF, the owner chose animation 1)', defaultOn: false },
  { key: 'settings.security', description: 'Security block on Settings: login details, 2-step, other devices, close account (owner 2026-12-13)', defaultOn: true },
  { key: 'dashboard.slate_look', description: 'Trader dashboard in dark slate with a green accent and a simple side menu (owner 2026-12-14)', defaultOn: true },
  { key: 'dashboard.home', description: 'Dashboard page: Portfolio, Last transactions, Trading accounts; opened after sign-in (owner 2026-12-14)', defaultOn: true },
  { key: 'dashboard.portfolio', description: 'Dashboard: Portfolio block (balance, money buttons, balances list)', defaultOn: true },
  { key: 'dashboard.last_tx', description: 'Dashboard: Last transactions block', defaultOn: true },
  { key: 'dashboard.account_cards', description: 'Dashboard: Trading account cards', defaultOn: true },
  { key: 'dashboard.real_only', description: 'Trader dashboard shows and opens real accounts only (off by owner request 2026-12-13: demo is back)', defaultOn: false },
  { key: 'profile.photo', description: 'Big round profile photo on My accounts, changed from Edit profile', defaultOn: true },
  { key: 'accounts.copies', description: 'My copies tab on My accounts (copy-trading investments)', defaultOn: true },
  { key: 'dashboard.pro_look', description: 'One calm black-and-gold look for the trader dashboard (owner 2026-12-13)', defaultOn: true },
  { key: 'dashboard.soft_glow', description: 'Soft yellow glow with a smooth grain on the trader-dashboard background (owner 2026-12-13)', defaultOn: true },
  { key: 'dashboard.stars', description: 'Star sky on the trader-dashboard background (off by owner request 2026-12-13)', defaultOn: false },
  { key: 'dashboard.earth', description: 'Earth of gold dots on the trader-dashboard background (off by owner request 2026-12-13)', defaultOn: false },
  { key: 'dashboard.still_sky', description: 'Still trader-dashboard background: no flying coins, still yellowish stars and Earth', defaultOn: true },
  { key: 'terminal.alerts', description: 'Web terminal: price alerts (sidebar clock, toolbar button, lines on the chart; kept in this browser)', defaultOn: true },
  { key: 'terminal.calendar', description: 'Web terminal: economic calendar panel and event marks on the time axis (needs a calendar source)', defaultOn: true },
  { key: 'terminal.replay', description: 'Web terminal: bar replay of the loaded history', defaultOn: true },
  { key: 'terminal.screenshot', description: 'Web terminal: save the chart as a picture', defaultOn: true },
  { key: 'terminal.layouts', description: 'Web terminal: chart layouts, pins and favourites saved on the server for each customer (Save, Save as new, Open layout with rename and delete)', defaultOn: true },
  { key: 'terminal.multi_chart', description: 'Web terminal: multi-chart grid (1 to 16 charts) with sync of symbol, frame, crosshair, time and drawings', defaultOn: true },
  { key: 'terminal.share', description: 'Web terminal: share a chart picture by link (Copy link, Open in new tab, Share on X); public page /snapshot/<id>', defaultOn: true },
  { key: 'terminal.light_theme', description: 'Web terminal: light theme switch in the header (dark stays the default)', defaultOn: true },
  { key: 'terminal.sessions', description: 'Web terminal: closed-market shading on the chart and market status on the tabs', defaultOn: true },
  { key: 'terminal.compare', description: 'Web terminal: Compare symbol window and compare lines on the chart', defaultOn: true },
  { key: 'terminal.scripts', description: 'Web terminal: { } Helogen Script editor and script plots on the chart (kept in this browser)', defaultOn: true },
  { key: 'terminal.signals', description: 'Web terminal: analyst signal lines (Settings → Show on chart → Signals)', defaultOn: true },
  { key: 'terminal.drawings', description: 'Web terminal: drawing toolbar (lines, Fibonacci, Gann, patterns, shapes, notes, positions) and drawings on the chart', defaultOn: true },
  { key: 'terminal.indicators', description: 'Web terminal: Indicators window (23 built-in studies with inputs, style, favorites) and their lines and panes', defaultOn: true },
  { key: 'terminal.quick_trade', description: 'Web terminal: Sell | spread | Buy buttons on the chart toolbar', defaultOn: true },
  { key: 'terminal.top_up', description: 'Web terminal: Top Up from the wallet in the balance panel (same rules as Transfer)', defaultOn: true },
  { key: 'accounts.trade', description: 'Trade button, terminal chooser and web terminal page (reference flow)', defaultOn: true },
  { key: 'site.fast_nav', description: 'Page changes without a full reload (internal links go through the Next.js router, prefetched on hover)', defaultOn: true },
  { key: 'markets.trade_list', description: 'Markets page as a trading list: tabs, search, day chart and daily change (owner 2026-12-13)', defaultOn: true },
  { key: 'markets.page', description: 'Markets page with overview cards, tabs and search (exchange look)', defaultOn: true },
  { key: 'shell.top_links', description: 'Main pages across the top bar on wide screens (exchange-style top menu). Off by owner request 2026-12-07: the side menu already has them', defaultOn: false },
  { key: 'home.story', description: 'Home page as a scroll story (pinned 3D crest hero, blur-in sections, phone section)', defaultOn: true },
  { key: 'home.live_markets', description: 'Live market view on the home page (candlestick chart, market cards; SiftingIO and Binance data)', defaultOn: true },
  { key: 'home.smooth_scroll', description: 'Smooth (eased) mouse-wheel scrolling on the home page', defaultOn: true },
  { key: 'fx.coin_drift', description: '3D coins drifting through the page background (home, sign-in, signed-in area)', defaultOn: true },
  { key: 'dashboard.space', description: 'Deep-space signed-in area: star sky and planet header on My accounts', defaultOn: true },
  { key: 'site.dynamic_config', description: 'Look, menu, contact details, home sections and announcements published from the staff panel (Design Studio). Off = the shipped look', defaultOn: true },
];

const g = globalThis as typeof globalThis & { __helogenLook?: FlagRegistry; __helogenLookSig?: string };
const SIG = `trader1|${DEFS.map((d) => `${d.key}:${d.defaultOn ? 1 : 0}`).join(',')}`;

export function lookFlags(): FlagRegistry {
  // Rebuilt when the list or a default changes (a dev reload keeps globalThis, and an unknown flag reads as OFF).
  if (!g.__helogenLook || g.__helogenLookSig !== SIG) {
    const f = new FlagRegistry();
    for (const d of DEFS) f.register(d);
    // Staff-panel trader settings win over the code default for the keys they may set.
    const base = f.isOn.bind(f);
    f.isOn = (key, ctx) => traderOverride(key) ?? base(key, ctx);
    g.__helogenLook = f;
    g.__helogenLookSig = SIG;
  }
  return g.__helogenLook;
}

/** Owner's rule 2026-12-13: the trader dashboard is real accounts only (flag dashboard.real_only). */
export function realOnly(): boolean {
  return lookFlags().isOn('dashboard.real_only');
}

/** Where a signed-in customer lands: the Dashboard while it is on (flag dashboard.home), else My accounts. */
export function homePath(): '/dashboard' | '/accounts' {
  return lookFlags().isOn('dashboard.home') ? '/dashboard' : '/accounts';
}

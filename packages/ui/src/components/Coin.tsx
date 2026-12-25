import { COIN_CODES } from './coin-codes.ts';
import { assetMark, networkMark } from './asset-marks.ts';

/**
 * Coin, network and market marks. Which asset gets a picture is decided only by the central list (asset-marks.ts):
 * a file from the bundled CC0 icon set that shows that same asset. Everything else (currencies, gold, oil, stocks,
 * networks without their own file, anything not on the list) gets a neutral round badge with its text identity
 * (€, Au, WTI, ARB) or its first letters. A code becomes a file path only when it is in COIN_CODES, so text from the
 * browser or the Admin CMS can never build a path.
 */

const QUOTES = ['USDT', 'USDC', 'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'BTC'];

const clean = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 24);

/** The logo code for a coin ("BTC", "usdt") or null when the list shows it as text. */
export function coinCode(coin: string): string | null {
  const code = assetMark(coin)?.logo ?? null;
  return code && COIN_CODES.has(code) ? code : null;
}

/** The base coin of a market symbol: BTCUSD → BTC, ETHUSDT → ETH, EURUSD → EUR. */
export function baseOf(symbol: string): string {
  const s = clean(symbol).replace(/[ -]/g, '');
  for (const q of QUOTES) if (s.length > q.length + 1 && s.endsWith(q)) return s.slice(0, -q.length);
  return s;
}

/** The logo code for a network ("TRC20", "BNB Chain") or null when the list shows it as text. */
export function networkCode(network: string): string | null {
  const code = networkMark(network)?.logo ?? null;
  return code && COIN_CODES.has(code) ? code : null;
}

const initials = (s: string) => clean(s).replace(/[ -]/g, '').slice(0, 3) || '?';

function Logo({ code, label, mark, size, className }: { code: string | null; label: string; mark?: string; size: number; className?: string }) {
  if (code) {
    return <img className={['h-coin', className].filter(Boolean).join(' ')} src={`/crypto/${code}.svg`} width={size} height={size} alt="" aria-hidden="true" decoding="async" draggable={false} />;
  }
  // Same size as a logo would be (so rows line up), text scaled to fit.
  const text = mark ?? initials(label);
  return (
    <span className={['h-coin', 'h-coin--blank', className].filter(Boolean).join(' ')} data-size={size > 28 ? 'lg' : size < 20 ? 'sm' : 'md'} aria-hidden="true"
      style={{ inlineSize: size, blockSize: size, fontSize: Math.max(6, Math.round(size * (text.length > 3 ? 0.27 : text.length > 2 ? 0.32 : 0.4))) }}>
      {text}
    </span>
  );
}

/** A coin's logo. Decorative: put the coin's name in text next to it. */
export function CoinIcon({ coin, size = 24, className }: { coin: string; size?: number; className?: string }) {
  return <Logo code={coinCode(coin)} label={coin} mark={assetMark(coin)?.text} size={size} className={className} />;
}

/** A market symbol's mark (BTCUSD shows the Bitcoin logo, EURUSD shows €, XAUUSD shows Au, USOIL shows WTI). */
/** Currency → flag file (public/flags, flag-icons 7.5.0, MIT). Fixed list: browser text never builds a path. */
const FLAGS: Record<string, string> = { USD: 'us', EUR: 'eu', GBP: 'gb', JPY: 'jp', CHF: 'ch', CAD: 'ca', AUD: 'au', NZD: 'nz' };
/** Metal symbols → their element mark and finish (owner, 2026-12-13: a logo for every metal). */
const METALS: Record<string, { text: string; tone: string }> = {
  XAU: { text: 'Au', tone: 'gold' }, XAG: { text: 'Ag', tone: 'silver' }, XPT: { text: 'Pt', tone: 'platinum' }, XPD: { text: 'Pd', tone: 'palladium' }, XCU: { text: 'Cu', tone: 'copper' },
};

/** Energy markets: a dark disc with a white oil drop (crude) or a flame (natural gas), like the owner's sample. */
const ENERGY: Record<string, 'oil' | 'gas'> = Object.assign(Object.create(null) as Record<string, 'oil' | 'gas'>, { USOIL: 'oil', UKOIL: 'oil', WTI: 'oil', BRENT: 'oil', XBRUSD: 'oil', XTIUSD: 'oil', XNGUSD: 'gas', NGAS: 'gas', NATGAS: 'gas' });

/** A forex pair as two round flags, the base in front (EURUSD: the EU flag over the US flag); null if not a pair. */
function PairFlags({ symbol, size, className }: { symbol: string; size: number; className?: string }) {
  const s = clean(symbol).replace(/[ -]/g, '');
  const own = (k: string) => (Object.hasOwn(FLAGS, k) ? FLAGS[k] : undefined);
  const a = own(s.slice(0, 3)), b = own(s.slice(3, 6));
  if (s.length !== 6 || !a || !b) return null;
  const f = Math.round(size * 0.72);
  return (
    <span className={['h-pair', className].filter(Boolean).join(' ')} style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
      <img className="h-pair__quote" src={`/flags/${b}.svg`} width={f} height={f} alt="" decoding="async" draggable={false} />
      <img className="h-pair__base" src={`/flags/${a}.svg`} width={f} height={f} alt="" decoding="async" draggable={false} />
    </span>
  );
}

export function SymbolIcon({ symbol, size = 24, className }: { symbol: string; size?: number; className?: string }) {
  const pair = PairFlags({ symbol, size, className });
  if (pair) return pair;
  const c = clean(symbol).replace(/[ -]/g, '');
  const m3 = c.slice(0, 3);
  const metal = Object.hasOwn(METALS, m3) ? METALS[m3] : undefined;
  if (metal) {
    // Metals like a pair (owner's sample): the metal's bars in front, the quote currency's flag behind.
    const q = c.slice(3, 6);
    const flag = Object.hasOwn(FLAGS, q) ? FLAGS[q] : undefined;
    const f = Math.round(size * 0.72);
    return (
      <span className={['h-pair', 'h-pair--metal', className].filter(Boolean).join(' ')} data-metal={metal.tone} style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
        {flag ? <img className="h-pair__quote" src={`/flags/${flag}.svg`} width={f} height={f} alt="" decoding="async" draggable={false} /> : null}
        <svg className="h-pair__base h-bars" viewBox="0 0 32 32" width={f} height={f}>
          <circle cx="16" cy="16" r="16" className="h-bars__disc" />
          <path className="h-bars__bar" d="M6.5 21.5 9 16h7l2.5 5.5z" />
          <path className="h-bars__bar" d="M15.5 21.5 18 16h7l2.5 5.5z" />
          <path className="h-bars__bar h-bars__bar--top" d="M11 15.2 13.5 9.8h7l2.5 5.4z" />
        </svg>
      </span>
    );
  }
  const energy = ENERGY[c];
  if (energy) {
    return (
      <span className={['h-coin', 'h-coin--energy', className].filter(Boolean).join(' ')} style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
        <svg viewBox="0 0 32 32" width={size} height={size}>
          <circle cx="16" cy="16" r="16" className="h-energy__disc" />
          {energy === 'oil'
            ? <path className="h-energy__mark" d="M16 6.5c3.6 5 6.2 8.6 6.2 12a6.2 6.2 0 0 1-12.4 0c0-3.4 2.6-7 6.2-12z" />
            : <path className="h-energy__mark" d="M16.6 5.5c.6 3.6 4.9 5.6 5.6 10.4.7 4.8-2.4 9.6-6.4 9.6s-6.6-3-6.4-7c.2-2.9 1.9-4.6 2.9-5.4-.1 2 .7 3.6 2 4.2-.6-4.6 1-9.1 2.3-11.8z" />}
        </svg>
      </span>
    );
  }
  const whole = assetMark(symbol);
  const base = whole ? clean(symbol) : baseOf(symbol);
  return <Logo code={coinCode(base)} label={base} mark={(whole ?? assetMark(base))?.text} size={size} className={className} />;
}

/** A network's logo (TRC20 shows the Tron logo). */
export function NetworkIcon({ network, size = 16, className }: { network: string; size?: number; className?: string }) {
  return <Logo code={networkCode(network)} label={network} mark={networkMark(network)?.text} size={size} className={className} />;
}

/** A coin logo with its network's logo as a small badge in the corner (USDT on Tron). */
export function CoinOnNetwork({ coin, network, size = 32 }: { coin: string; network?: string | null; size?: number }) {
  return (
    <span className="h-coinnet" data-size={size}>
      <CoinIcon coin={coin} size={size} />
      {network ? <NetworkIcon network={network} size={Math.round(size * 0.5)} className="h-coinnet__net" /> : null}
    </span>
  );
}

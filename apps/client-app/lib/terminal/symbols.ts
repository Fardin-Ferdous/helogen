// Symbol helpers for the terminal's tabs and INSTRUMENTS list (owner's screenshots 2026-12-13): short names like the
// reference (BTC, ETH/BTC, EUR/USD) and the category lists of the Favorites dropdown. Display only.
const QUOTES = ['USDT', 'USDC', 'USD', 'BTC', 'ETH', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'SGD', 'HKD', 'ZAR', 'TRY', 'MXN', 'NOK', 'SEK', 'PLN', 'CNH'] as const;

/** Base and quote of a pair-like symbol (EURUSD → EUR, USD; ETHBTC → ETH, BTC); null for USOIL, USTEC and the like. */
export function splitSymbol(symbol: string): { base: string; quote: string } | null {
  for (const q of QUOTES) {
    if (symbol.length > q.length + 1 && symbol.endsWith(q)) {
      const base = symbol.slice(0, -q.length);
      if (/^[A-Z]{2,6}$/.test(base)) return { base, quote: q };
    }
  }
  return null;
}

/** Short tab name like the reference: crypto against USD shows the coin only (BTC); other pairs show BASE/QUOTE. */
export function symbolLabel(symbol: string, category?: string): string {
  const p = splitSymbol(symbol);
  if (!p) return symbol;
  if (category === 'crypto' && p.quote === 'USD') return p.base;
  if (category && category !== 'forex' && category !== 'crypto' && category !== 'metals') return symbol;
  return `${p.base}/${p.quote}`;
}

/* ---------------- categories (Favorites dropdown) ---------------- */
export const GROUPS = ['favorites', 'mostTraded', 'topMovers', 'majors', 'metals', 'crypto', 'indices', 'stocks', 'energy', 'exotic', 'minors', 'all'] as const;
export type Group = (typeof GROUPS)[number];
const MAJOR = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'NZDUSD']);
const MAJOR_CCY = new Set(['EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'USD']);
export function forexKind(symbol: string): 'majors' | 'minors' | 'exotic' {
  if (MAJOR.has(symbol)) return 'majors';
  const p = splitSymbol(symbol);
  if (p && MAJOR_CCY.has(p.base) && MAJOR_CCY.has(p.quote) && p.base !== 'USD' && p.quote !== 'USD') return 'minors';
  return 'exotic';
}
export interface DayData { day: Record<string, { open: number | null; closes: number[] }>; popular: string[] }

export interface GroupQuote { symbol: string; category?: string }
export function filterGroup<Q extends GroupQuote>(group: Group, quotes: readonly Q[], favs: readonly string[], day: DayData | null): Q[] {
  const by = new Map(quotes.map((q) => [q.symbol, q] as const));
  switch (group) {
    case 'favorites': return favs.map((s) => by.get(s)).filter((q): q is Q => !!q);
    case 'mostTraded': return (day?.popular ?? []).map((s) => by.get(s)).filter((q): q is Q => !!q);
    case 'topMovers': {
      const ch = (s: string) => { const d = day?.day[s]; const last = d?.closes.at(-1); return d?.open && last ? Math.abs(last - d.open) / d.open : null; };
      return quotes.filter((q) => ch(q.symbol) !== null).sort((a, b) => (ch(b.symbol) ?? 0) - (ch(a.symbol) ?? 0)).slice(0, 15);
    }
    case 'majors': case 'minors': case 'exotic': return quotes.filter((q) => q.category === 'forex' && forexKind(q.symbol) === group);
    case 'all': return [...quotes];
    default: return quotes.filter((q) => q.category === group);
  }
}


/** "1.08500" → 108500 points at `d` digits; null when it is not a plain number with at most `d` decimals. */
const points = (v: string, d: number): number | null => {
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(v.trim())) return null;
  const [i, f = ''] = v.trim().split('.') as [string, string?];
  return f.length > d ? null : Number(i + f.padEnd(d, '0'));
};
/** Spread like the reference: "0.6" pips on 3- and 5-digit prices, else the price gap ("6.40"). */
export function spreadNumber(bid: string | null, ask: string | null, digits: number): string | null {
  const b = bid ? points(bid, digits) : null;
  const a = ask ? points(ask, digits) : null;
  if (b === null || a === null || a < b) return null;
  if (digits === 3 || digits === 5) return ((a - b) / 10).toFixed(1);
  const s = String(a - b).padStart(digits + 1, '0');
  return digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
}

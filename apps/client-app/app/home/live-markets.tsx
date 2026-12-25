'use client';
// "Trade without limits" on the home page: a market view with real candles for forex, crypto, commodities and US
// stocks (SiftingIO and Binance, read by our server; no key ever reaches the browser). It shows prices only: there is
// no Buy or Sell here, and "Explore full terminal" goes to the signed-in trading terminal. Every state is shown
// plainly: live, delayed, market closed, not available, loading, offline, error, empty (indices: no source yet).
import { memo, useEffect, useMemo, useState } from 'react';
import { useUI, CoinIcon, assetMark, type MessageKey } from '@helogen/ui';
import { PriceChart, type RawCandle } from '@/app/_chart/price-chart';
import { INDICATORS, type IndicatorId } from '@/lib/indicators';
import { useMarketList, useChart, useOnScreen, useOnline, CAT_EVENT, type MarketCat, type QuoteRow, type Timeframe, type FeedState } from './market-data';
import './live-markets.css';

const CATS: readonly MarketCat[] = ['forex', 'crypto', 'commodities', 'stocks', 'indices'];
const TFS: readonly Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'];
const TF_MIN: Record<Timeframe, number> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240, '1D': 1440, '1W': 10080, '1M': 43200 };
const IND_SHORT: Record<IndicatorId, string> = { ma: 'MA', ema: 'EMA', bb: 'BB', rsi: 'RSI', macd: 'MACD' };
const FIRST: Record<MarketCat, string> = { forex: 'EURUSD', crypto: 'BTCUSDT', commodities: 'XAUUSD', stocks: 'AAPL', indices: '' };
const CRYPTO_BASE = /^(BTC|ETH|BNB|SOL|XRP)USDT$/;
const COMMODITY_SHORT: Record<string, string> = { XAUUSD: 'XAU/USD', XAGUSD: 'XAG/USD', WTIUSD: 'WTI', UKOUSD: 'Brent', NATGAS: 'Nat Gas' };

/** How a market's symbol is written for people: EUR/USD, BTC/USDT, XAU/USD, AAPL. */
export function prettySymbol(symbol: string, cat: MarketCat): string {
  if (cat === 'forex') return `${symbol.slice(0, 3)}/${symbol.slice(3)}`;
  if (cat === 'crypto') return symbol.replace(/USDT$/, '/USDT');
  if (cat === 'commodities') return COMMODITY_SHORT[symbol] ?? symbol;
  return symbol;
}

// Text marks come from the one branding list (@helogen/ui asset-marks): currency signs, element symbols, tickers.
const markText = (code: string) => assetMark(code)?.text;

/**
 * The market's mark. Crypto: the coin's logo. Forex: the two currencies' signs (€ over $), no invented logos.
 * Metals: their element symbols (Au, Ag). Energy and stocks: the ticker as plain text (company logos are not on file).
 */
export function MarketMark({ symbol, cat, size = 28 }: { symbol: string; cat: MarketCat; size?: number }) {
  const m = CRYPTO_BASE.exec(symbol);
  if (cat === 'crypto' && m?.[1]) return <CoinIcon coin={m[1]} size={size} />;
  if (cat === 'forex') {
    const base = symbol.slice(0, 3), quote = symbol.slice(3);
    const sb = markText(base) ?? base, sq = markText(quote) ?? quote;
    return (
      <span className="lm-pair" style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
        <span className="lm-pair__a" style={{ fontSize: Math.round(size * (sb.length > 1 ? 0.3 : 0.46)) }}>{sb}</span>
        <span className="lm-pair__b" style={{ fontSize: Math.round(size * (sq.length > 1 ? 0.22 : 0.3)) }}>{sq}</span>
      </span>
    );
  }
  const text = markText(symbol) ?? markText(symbol.replace(/USD$/, '')) ?? symbol.slice(0, 4);
  return <span className="lm-mark" style={{ inlineSize: size, blockSize: size, fontSize: Math.round(size * (text.length > 3 ? 0.27 : text.length > 2 ? 0.31 : 0.38)) }} aria-hidden="true">{text}</span>;
}

export function fmt(v: number | null, digits: number, locale: string): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function pct(v: number | null, locale: string): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}
/** When a price is from: the time only if under 12 hours old, else the day and time, so a Friday price is never read as today's. */
export function quoteTime(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', Date.now() - at < 12 * 3_600_000
    ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
    : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
const dir = (v: number | null) => (v === null || v === 0 ? '' : v > 0 ? ' is-up' : ' is-down');

/** One symbol chip. Memoised: a list refresh re-renders only the chips whose numbers changed. */
const Chip = memo(function Chip({ row, on, locale, onPick }: { row: QuoteRow; on: boolean; locale: string; onPick: (s: string) => void }) {
  return (
    <button type="button" role="tab" aria-selected={on} className={`lm-chip${on ? ' is-on' : ''}`} onClick={() => onPick(row.symbol)}>
      <MarketMark symbol={row.symbol} cat={row.cat} size={24} />
      <span className="lm-chip__txt">
        <strong>{prettySymbol(row.symbol, row.cat)}</strong>
        <small className="num">{fmt(row.last, row.digits, locale)}</small>
      </span>
      <small className={`lm-chip__chg num${dir(row.changePct)}`}>{pct(row.changePct, locale)}</small>
    </button>
  );
});

function StateDot({ state, label }: { state: FeedState; label: string }) {
  return <span className={`lm-state lm-state--${state}`}><i aria-hidden="true" />{label}</span>;
}

export function LiveMarkets() {
  const { t, locale } = useUI();
  const [ref, onScreen] = useOnScreen<HTMLDivElement>();
  const online = useOnline();
  const [cat, setCat] = useState<MarketCat>('forex');
  const [symbol, setSymbol] = useState(FIRST.forex);
  const [tf, setTf] = useState<Timeframe>('1h');
  const [inds, setInds] = useState<IndicatorId[]>([]);
  const list = useMarketList(onScreen);
  const chart = useChart(symbol || 'none', tf, onScreen && Boolean(symbol));

  const rows = useMemo(() => (list.rows ?? []).filter((r) => r.cat === cat), [list.rows, cat]);
  const row = useMemo(() => list.rows?.find((r) => r.symbol === symbol) ?? null, [list.rows, symbol]);

  // The market cards further down the page pick a category here.
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<unknown>).detail;
      if (typeof c === 'string' && (CATS as readonly string[]).includes(c)) { setCat(c as MarketCat); setSymbol(FIRST[c as MarketCat]); }
    };
    window.addEventListener(CAT_EVENT, on);
    return () => window.removeEventListener(CAT_EVENT, on);
  }, []);

  function pickCat(c: MarketCat) { setCat(c); setSymbol(FIRST[c]); }
  const toggle = (k: IndicatorId) => setInds((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]));

  // The chart answer wins for the head (it is newer); the list fills in while the chart loads.
  const head: QuoteRow | null = chart.data && chart.data.symbol === symbol ? chart.data : row;
  const digits = head?.digits ?? 2;
  const k = 10 ** digits;
  const raw: RawCandle[] = useMemo(
    () => (chart.data && chart.data.symbol === symbol && chart.data.tf === tf ? chart.data.bars.map((b) => ({ t: b.t, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k, v: b.v })) : []),
    [chart.data, symbol, tf, k],
  );
  const state: FeedState = head?.state ?? 'unavailable';
  const spread = head?.bid !== null && head?.bid !== undefined && head.ask !== null ? head.ask - head.bid : null;
  // Today: the time only. Older (a closed market): the date too, so a Friday price is never read as today's.
  const time = head?.at ? quoteTime(head.at, locale) : null;
  const fullDays = TF_MIN[tf] >= 1440;
  const hasBars = raw.length > 0;

  let body: React.ReactNode;
  if (cat === 'indices') body = <div className="lm-msg"><p>{t('lm.empty.indices')}</p></div>;
  else if (!hasBars && chart.loading) body = <div className="lm-skel" role="status" aria-label={t('lm.loading')}><span /><span /><span /><span /><span /><span /><span /><span /></div>;
  else if (!hasBars && chart.error) body = <div className="lm-msg" role="alert"><p>{t('lm.err')}</p><button type="button" className="st-pill" onClick={chart.retry}>{t('lm.retry')}</button></div>;
  else if (!hasBars) body = <div className="lm-msg"><p>{t(state === 'nokey' ? 'lm.empty.nokey' : 'lm.empty.none')}</p>{state === 'nokey' ? null : <button type="button" className="st-pill" onClick={chart.retry}>{t('lm.retry')}</button>}</div>;
  else body = (
    <PriceChart symbol={symbol} name={head?.name ?? symbol} digits={digits} raw={raw} tf={TF_MIN[tf]} type="candles" grouped volume wheel="ctrl"
      bid={typeof head?.bid === 'number' ? head.bid * k : null} ask={typeof head?.ask === 'number' ? head.ask * k : null} lines={NO_LINES} tool="cross" indicators={inds} />
  );

  const notice = !online ? t('lm.offline') : hasBars && chart.error ? t('lm.stale') : state === 'closed' && hasBars ? t('lm.closedNote') : null;

  return (
    <div ref={ref} className="lm" aria-label={t('lm.label')} role="region">
      <div className="lm-top">
        <div className="lm-cats" role="tablist" aria-label={t('lm.symbols')}>
          {CATS.map((c) => (
            <button key={c} type="button" role="tab" aria-selected={cat === c} className={`lm-cat${cat === c ? ' is-on' : ''}`} onClick={() => pickCat(c)}>
              {t(`lm.cat.${c}` as MessageKey)}
            </button>
          ))}
        </div>
        {cat !== 'indices' && head ? <StateDot state={state} label={t(`lm.state.${state}` as MessageKey)} /> : null}
      </div>

      {cat !== 'indices' ? (
        <div className="lm-syms" role="tablist" aria-label={t(`lm.cat.${cat}` as MessageKey)}>
          {rows.length ? rows.map((r) => <Chip key={r.symbol} row={r} on={r.symbol === symbol} locale={locale} onPick={setSymbol} />)
            : list.rows === null && !list.error ? Array.from({ length: 5 }, (_, i) => <span key={i} className="lm-chip lm-chip--skel" aria-hidden="true" />)
            : null}
        </div>
      ) : null}

      {cat !== 'indices' ? (
        <div className="lm-head">
          <div className="lm-id">
            <MarketMark symbol={symbol} cat={cat} size={40} />
            <div>
              <p className="lm-id__sym">{prettySymbol(symbol, cat)}</p>
              <p className="lm-id__name">{head?.name ?? ''}</p>
            </div>
          </div>
          <div className="lm-px">
            <p className="lm-px__last num">{fmt(head?.last ?? null, digits, locale)}</p>
            <p className={`lm-px__chg num${dir(head?.changePct ?? null)}`}>
              {pct(head?.changePct ?? null, locale)}{head?.changeBasis ? <small> · {t(head.changeBasis === '24h' ? 'lm.change.24h' : 'lm.change.day')}</small> : null}
            </p>
          </div>
          {head?.bid !== null && head?.bid !== undefined && head.ask !== null ? (
            <dl className="lm-ba">
              <div><dt>{t('lm.bid')}</dt><dd className="num is-down">{fmt(head.bid, digits, locale)}</dd></div>
              <div><dt>{t('lm.ask')}</dt><dd className="num is-up">{fmt(head.ask, digits, locale)}</dd></div>
              <div><dt>{t('lm.spread')}</dt><dd className="num">{fmt(spread, digits, locale)}</dd></div>
            </dl>
          ) : null}
        </div>
      ) : null}

      {cat !== 'indices' ? (
        <div className="lm-tools">
          <div className="lm-tfs" role="group" aria-label={t('lm.tf')}>
            {TFS.map((f) => (
              <button key={f} type="button" className={`lm-tb${tf === f ? ' is-on' : ''}`} aria-pressed={tf === f} onClick={() => setTf(f)}>{f}</button>
            ))}
          </div>
          <div className="lm-inds" role="group" aria-label={t('lm.ind')}>
            {INDICATORS.map((k2) => (
              <button key={k2} type="button" className={`lm-tb${inds.includes(k2) ? ' is-on' : ''}`} aria-pressed={inds.includes(k2)}
                title={t(`ht.ind.${k2}` as MessageKey)} onClick={() => toggle(k2)}>{IND_SHORT[k2]}</button>
            ))}
          </div>
        </div>
      ) : null}

      {notice ? <p className="lm-notice" role="status">{notice}</p> : null}
      <div className={`lm-chart${fullDays ? ' is-days' : ''}`}>{body}</div>

      <div className="lm-foot">
        <p className="lm-meta">
          {head && cat !== 'indices' ? <span>{t('lm.source', { source: head.source })}</span> : null}
          {time && cat !== 'indices' ? <span className="num">{t('lm.updated', { time })}</span> : null}
          <span className="lm-hint">{t('lm.zoomHint')}</span>
        </p>
        <p className="lm-note">{t('lm.note')}</p>
        <a className="h-btn h-btn--primary lm-full" href="/terminal">{t('lm.full')}</a>
      </div>
    </div>
  );
}

const NO_LINES: [] = [];

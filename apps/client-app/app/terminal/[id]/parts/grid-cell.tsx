'use client';
// One more chart of a multi-chart grid (owner's brief §8). It loads its own bars (the customer's price rule, same
// history service as the main chart), follows the live price between corrections, and draws its type, indicators
// and drawings. Trading lines, drawing tools and menus stay on the chart in focus: a click here makes this chart the
// one in focus.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useUI } from '@helogen/ui';
import { applyTick, mergeFresh } from '@helogen/market/frames';
import { PriceChart, type CrossBus, type RawCandle, type ViewAt } from '@/app/_chart/price-chart';
import type { ChartState } from '@/lib/terminal/workspace';
import { DEFAULT_RIGHT_BARS, DEFAULT_START_BARS, paintKey, shownDigits, type ChartStyle } from '@/lib/terminal/chart-style';
import type { Shape } from '@/lib/terminal/shapes';
import { toPoints } from './order-form';
import { PairIcon } from './instrument-tabs';
import type { Quote } from './side-panels';

type Bars = { symbol: string; tf: number; digits: number; candles: RawCandle[] };

export function GridCell({ chart, quote, drawings, crossBus, viewAt, tz, breaks, grid, volume, look, onFocus, label }: {
  chart: ChartState; quote: Quote | undefined; drawings: readonly Shape[]; crossBus?: CrossBus; viewAt: ViewAt | null;
  tz: string; breaks: boolean; grid: boolean; volume: boolean; look: ChartStyle; onFocus: () => void; label: string;
}) {
  const { t } = useUI();
  const [bars, setBars] = useState<Bars | null>(null);
  const [failed, setFailed] = useState(false);
  const want = useRef({ symbol: chart.symbol, tf: chart.tf });
  want.current = { symbol: chart.symbol, tf: chart.tf };
  useEffect(() => {
    let alive = true;
    const load = async (tail: boolean) => {
      const { symbol, tf } = want.current;
      const q = `symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=${tail ? 60 : 600}`;
      const r = await fetch(`/api/prices/history?${q}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
      if (!alive) return;
      if (r?.status === 401) { window.location.assign('/login'); return; }
      const got = r?.ok ? ((await r.json().catch(() => null)) as (Bars & { candles: RawCandle[] }) | null) : null;
      if (!alive || want.current.symbol !== symbol || want.current.tf !== tf) return;
      if (!got || !Array.isArray(got.candles) || got.tf !== tf) { if (!tail) setFailed(true); return; }
      setFailed(false);
      setBars((b) => (tail && b && b.symbol === symbol && b.tf === tf
        ? { ...b, digits: got.digits, candles: mergeFresh(b.candles, got.candles) }
        : { symbol, tf, digits: got.digits, candles: got.candles }));
    };
    setBars((b) => (b && b.symbol === chart.symbol && b.tf === chart.tf ? b : null));
    void load(false);
    const id = window.setInterval(() => { if (!document.hidden) void load(true); }, 20_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [chart.symbol, chart.tf]);
  // The newest bar follows the live price (this account's bid), as on the main chart.
  const bid = quote && !quote.stale ? quote.bid : null;
  useEffect(() => {
    if (!bid) return;
    setBars((b) => {
      if (!b || b.symbol !== chart.symbol) return b;
      const pts = toPoints(bid, b.digits);
      const next = pts === null ? null : applyTick(b.candles, b.tf, typeof quote?.ts === 'number' ? quote.ts : Date.now(), pts);
      return next ? { ...b, candles: next } : b;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one step per new price
  }, [bid, chart.symbol]);
  const ready = bars && bars.symbol === chart.symbol && bars.tf === chart.tf;
  const bidP = useMemo(() => (ready && bid ? toPoints(bid, bars!.digits) : null), [ready, bid, bars]);
  return (
    <div className="tm-cell" role="group" aria-label={label} onPointerDownCapture={onFocus} onFocusCapture={onFocus}>
      {ready ? (
        <PriceChart variant="terminal" symbol={chart.symbol} name={quote?.name ?? chart.symbol} digits={bars!.digits} precision={shownDigits(look, bars!.digits)} raw={bars!.candles} tf={chart.tf} grouped type={chart.type}
          bid={bidP} ask={null} lines={[]} tool="cross" studyList={chart.studies} shapes={drawings} volume={volume} grid={grid} tz={tz} sessionBreaks={breaks}
          icon={<PairIcon symbol={chart.symbol} category={quote?.category} size={16} />} crossBus={crossBus} viewAt={viewAt} rightBars={look.rightBars ?? DEFAULT_RIGHT_BARS} startBars={look.startBars ?? DEFAULT_START_BARS} paintKey={paintKey(look)} legendShow={look.legend} watermark={look.watermark} />
      ) : (
        <div className="ht-empty"><strong>{failed ? t('tm.grid.noData', { symbol: chart.symbol }) : t('ht.chartWait')}</strong></div>
      )}
    </div>
  );
}

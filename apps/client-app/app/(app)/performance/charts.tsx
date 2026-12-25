'use client';
// Performance charts (owner 2026-12-13, Exness idea): one chart at a time, picked with tabs: net profit, closed orders,
// trading volume and equity (owner 13:37: Equity replaces result over time; saved daily, migration 0057), grouped by day, week, month or year (the filter's "Show by"). Real closed trades
// only; the server groups and sends whole numbers as strings, so money never turns into a float before display.
import { useState } from 'react';
import { BarChart, LineChart, StateView, useUI, type ChartPoint } from '@helogen/ui';

type Kind = 'net' | 'orders' | 'volume' | 'equity';
export interface PerfSeries { net: ChartPoint[]; orders: ChartPoint[]; volume: ChartPoint[]; curve: ChartPoint[]; equity: ChartPoint[] }

export function PerfCharts({ series, currency }: { series: PerfSeries; currency: string }) {
  const { t } = useUI();
  const [kind, setKind] = useState<Kind>('net');
  const tabs: { id: Kind; label: string }[] = [
    { id: 'net', label: t('pf.c.net') },
    { id: 'orders', label: t('pf.c.orders') },
    { id: 'volume', label: t('pf.c.volume') },
    { id: 'equity', label: t('pf.c.equity') },
  ];
  const label = tabs.find((x) => x.id === kind)!.label;
  const common = { currency, title: label, tableLabel: t('pf.table'), dayLabel: t('pf.day'), valueLabel: label };
  return (
    <div className="pf-charts">
      <div className="pf-seg" role="group" aria-label={t('pf.charts')}>
        {tabs.map((x) => (
          <button key={x.id} type="button" className="pf-seg__btn" aria-pressed={kind === x.id} onClick={() => setKind(x.id)}>{x.label}</button>
        ))}
      </div>
      {kind === 'net' ? <BarChart points={series.net} {...common} /> : null}
      {kind === 'orders' ? <BarChart points={series.orders} unit="count" {...common} /> : null}
      {kind === 'volume' ? <BarChart points={series.volume} unit="lots" {...common} /> : null}
      {kind === 'equity' ? (series.equity.length ? <LineChart points={series.equity} {...common} /> : <StateView state="empty" title={t('pf.c.equityEmpty')} message={t('pf.c.equityEmptyText')} />) : null}
      {kind === 'equity' && series.equity.length ? <p className="small pf-note">{t('pf.c.equityNote')}</p> : null}
    </div>
  );
}

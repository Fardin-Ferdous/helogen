import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t } from '@helogen/ui';
import { requireUser, currentLocale, currentTerminal } from '@/lib/session';
import { lookFlags } from '@/lib/look';
import { MarketBoard } from './board';
import { TradeList } from './trade-list';
import './markets.css';

export const metadata: Metadata = { title: 'Markets' };

// The trading list (flag markets.trade_list, owner 2026-12-13) replaces the card board; switching the flag off brings
// the cards back.
// Signed-in only (the layout and this page both check the session). Prices come from /api/prices, which checks again.
export default async function MarketsPage() {
  await requireUser();
  if (!lookFlags().isOn('markets.page')) notFound();
  const [locale, choice] = await Promise.all([currentLocale(), currentTerminal()]);
  return (
    <div className="page">
      <header className="page__head">
        <h1>{t(locale, 'mkt.title')}</h1>
        <p>{t(locale, 'mkt.page.lead')}</p>
      </header>
      {lookFlags().isOn('markets.trade_list') ? <TradeList choice={choice} /> : <MarketBoard choice={choice} />}
    </div>
  );
}

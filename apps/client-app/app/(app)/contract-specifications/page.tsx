import type { Metadata } from 'next';
import { t, Banner, Card } from '@helogen/ui';
import { requireUser, currentLocale, currentTerminal } from '@/lib/session';
import { contractSpecs, SPEC_MARKETS, type SpecMarket } from '@/lib/specs';
import { SpecsTable } from './table';
import '../markets/markets.css';
import '../accounts/accounts.css';
import './specs.css';

export const metadata: Metadata = { title: 'Contract specifications' };

// Signed-in page (owner, 2026-12-13), opened from "Contract specifications" when opening an account. Forex first, then
// the other markets that have symbols. ?market=<name> picks the first tab; only known names count.
export default async function ContractSpecsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const [locale, sp] = await Promise.all([currentLocale(), searchParams]);
  const head = <header className="page__head"><a className="link small" href="/accounts">← {t(locale, 'acc.back')}</a><h1>{t(locale, 'cs.title')}</h1><p>{t(locale, 'cs.lead')}</p></header>;
  const data = await contractSpecs().catch(() => null);
  if (!data) return <div className="page">{head}<Banner tone="error" title={t(locale, 'cs.error')} /></div>;
  const markets = SPEC_MARKETS.filter((m) => m === 'forex' || data.rows.some((r) => r.market === m));
  const asked = typeof sp.market === 'string' ? sp.market : '';
  const start: SpecMarket = (markets as readonly string[]).includes(asked) ? (asked as SpecMarket) : 'forex';
  return (
    <div className="page cs-page">
      {head}
      <Card><SpecsTable choice={await currentTerminal()} rows={data.rows} types={data.types} markets={markets} startMarket={start} /></Card>
    </div>
  );
}

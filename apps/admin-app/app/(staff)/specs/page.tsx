import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField } from '@helogen/ui';
import { defaultSpec, formatVolume, type Category } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestSpecAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Contract specs' };

// Contract specifications per symbol: units in one lot, lot size limits and the highest leverage. Open trades keep the
// contract size they opened with. Every change needs an admin's approval.
export default async function Specs({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('pricing.edit');
  const s = (await services())!;
  const q = await searchParams;
  const [symbols, specs, requests, names] = await Promise.all([
    s.query(`SELECT symbol, name, category, enabled FROM market_symbols ORDER BY sort_order, symbol`, []),
    s.specs.all(true), s.staff.requests('pending'), staffNames(s),
  ]);
  const rows = symbols.map((r) => {
    const symbol = String(r.symbol), category = r.category as Category;
    const own = specs.get(symbol);
    return { symbol, name: String(r.name), category, enabled: Boolean(r.enabled), spec: own ?? defaultSpec(symbol, category), own: Boolean(own) };
  });
  const editing = typeof q.edit === 'string' ? rows.find((r) => r.symbol === q.edit) : undefined;
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'symbol_specs');
  return (
    <>
      <h1>Contract specs</h1>
      <p className="small">Units in one lot, lot limits and the highest leverage per symbol. A customer&apos;s leverage is capped at the symbol&apos;s maximum. Open trades keep the contract size they opened with. Every change needs an admin&apos;s approval.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.summary)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title={`Symbols (${rows.length})`}>
        <table className="tbl">
          <thead><tr><th>Symbol</th><th>Contract size</th><th>Lots (min – max, step)</th><th>Max leverage</th><th>Market</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.symbol}>
              <td><strong>{r.symbol}</strong><div className="small">{r.name} · {r.category}{r.own ? '' : ' · default'}</div></td>
              <td className="small num">{r.spec.contractSize.toLocaleString('en')}</td>
              <td className="small num">{formatVolume(r.spec.minVolume)} – {formatVolume(r.spec.maxVolume)}, {formatVolume(r.spec.volumeStep)}</td>
              <td className="small num">1:{r.spec.maxLeverage}</td>
              <td><StatusPill tone={r.enabled ? 'success' : 'neutral'}>{r.enabled ? 'On' : 'Off'}</StatusPill></td>
              <td><a className="small" href={`/specs?edit=${r.symbol}`}>Edit</a></td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      {editing ? (
        <Card title={`Edit ${editing.symbol}`}><FocusHere />
          <p className="small"><a href="/specs">Cancel edit</a></p>
          <ActionForm action={requestSpecAction} key={editing.symbol}>
            <input type="hidden" name="symbol" value={editing.symbol} />
            <div className="grid-2">
              <TextField label="Contract size (units in 1 lot)" name="contractSize" defaultValue={String(editing.spec.contractSize)} maxLength={7} inputMode="numeric" numeric required />
              <TextField label="Maximum leverage (1:N)" name="maxLeverage" defaultValue={String(editing.spec.maxLeverage)} maxLength={4} inputMode="numeric" numeric required />
              <TextField label="Smallest volume (lots)" name="minVolume" defaultValue={formatVolume(editing.spec.minVolume)} maxLength={6} inputMode="decimal" numeric required />
              <TextField label="Largest volume (lots)" name="maxVolume" defaultValue={formatVolume(editing.spec.maxVolume)} maxLength={6} inputMode="decimal" numeric required />
              <TextField label="Volume step (lots)" name="volumeStep" defaultValue={formatVolume(editing.spec.volumeStep)} maxLength={6} inputMode="decimal" numeric required />
            </div>
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save changes</Submit>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}

import type { Metadata } from 'next';
import { Card, Banner, TextField, SelectField } from '@helogen/ui';
import { CATEGORIES, bpText, daysText, DAY_NAMES, ROLLOVER_MINUTE, type SwapRow } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestSwapAction, requestSwapFreeAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Swaps' };

const rollover = `${String(Math.floor(ROLLOVER_MINUTE / 60)).padStart(2, '0')}:${String(ROLLOVER_MINUTE % 60).padStart(2, '0')} UTC`;

// Swap (overnight fee): a yearly percent of the trade's value at its open price, charged at each daily rollover on the
// days picked, 3 nights on the triple day. Minus = the customer pays. Swap-free account types and customers pay none.
// The swap is part of the trade's result and reaches the balance when the trade closes. Every change needs an admin's approval.
export default async function Swaps({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('pricing.edit');
  const s = (await services())!;
  const q = await searchParams;
  const [symbols, book, types, requests, names] = await Promise.all([
    s.query(`SELECT symbol, category FROM market_symbols ORDER BY sort_order, symbol`, []),
    s.swaps.list(true), s.accountTypes.fresh(), s.staff.requests('pending'), staffNames(s),
  ]);
  const categoryOf = new Map(symbols.map((r) => [String(r.symbol), String(r.category)]));
  const rows = [
    ...CATEGORIES.map((c) => ({ scope: c as string })),
    ...[...book.rates.keys()].filter((k) => !(CATEGORIES as readonly string[]).includes(k)).sort().map((k) => ({ scope: k })),
  ].map((r) => ({ ...r, rate: book.rates.get(r.scope) }));
  const editScope = typeof q.edit === 'string' ? q.edit : undefined;
  const editing: { scope: string; rate: SwapRow | undefined } | undefined = !editScope ? undefined
    : rows.find((r) => r.scope === editScope) ?? (categoryOf.has(editScope) ? { scope: editScope, rate: book.rates.get(categoryOf.get(editScope)!) } : undefined);
  const scopeOptions = [
    ...CATEGORIES.map((c) => ({ value: c as string, label: `All ${c}` })),
    ...symbols.map((r) => ({ value: String(r.symbol), label: `${String(r.symbol)} (${String(r.category)})` })),
  ];
  const typeName = new Map(types.all().map((t) => [t.id, t.name]));
  const free = book.free.filter((f) => f.active);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && (r.payload.section === 'symbol_swaps' || r.payload.section === 'swap_free'));
  const rateForm = (e: { scope: string; rate: SwapRow | undefined } | undefined) => (
    <ActionForm action={requestSwapAction} key={e?.scope ?? 'new'} resetOnOk={!e}>
      {e ? <input type="hidden" name="scope" value={e.scope} /> : <SelectField label="Market" name="scope" options={scopeOptions} required />}
      <div className="grid-2">
        <TextField label="Buy trades: % a year" name="long" defaultValue={e?.rate ? bpText(e.rate.long_bp) : ''} maxLength={7} inputMode="decimal" required hint="Minus = the customer pays, like -3.00" />
        <TextField label="Sell trades: % a year" name="short" defaultValue={e?.rate ? bpText(e.rate.short_bp) : ''} maxLength={7} inputMode="decimal" required hint="Minus = the customer pays, like -3.00" />
      </div>
      <fieldset className="stack"><legend className="small">Rollover days</legend>
        <div className="row">{DAY_NAMES.map((d, i) => (
          <label key={d} className="row"><input type="checkbox" name="days" value={String(i)} defaultChecked={e?.rate ? e.rate.days.includes(String(i)) : i >= 1 && i <= 5} /> {d}</label>
        ))}</div>
      </fieldset>
      <SelectField label="Triple swap (3 nights) on" name="tripleDay" defaultValue={e?.rate?.triple_day === null || e?.rate?.triple_day === undefined ? (e?.rate ? 'none' : '3') : String(e.rate.triple_day)}
        options={[{ value: 'none', label: 'None' }, ...DAY_NAMES.map((d, i) => ({ value: String(i), label: d }))]} />
      <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
      <Submit>Ask to save swap</Submit>
    </ActionForm>
  );
  return (
    <>
      <h1>Swaps</h1>
      <p className="small">The overnight fee, charged at the {rollover} rollover on trades open before it. It is a yearly percent of the trade&apos;s value at its open price. Minus means the customer pays. Swap-free account types and customers pay none. Every change needs an admin&apos;s approval.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.summary)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title="Swap rates">
        <table className="tbl">
          <thead><tr><th>Market</th><th>Buy (% a year)</th><th>Sell (% a year)</th><th>Rollover days</th><th>Triple</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.scope}>
              <td><strong>{r.scope}</strong><div className="small">{(CATEGORIES as readonly string[]).includes(r.scope) ? 'category' : 'one symbol (overrides its category)'}</div></td>
              <td className="small num">{r.rate ? bpText(r.rate.long_bp) : '—'}</td>
              <td className="small num">{r.rate ? bpText(r.rate.short_bp) : '—'}</td>
              <td className="small">{r.rate ? daysText(r.rate.days) : 'No swap'}</td>
              <td className="small">{r.rate?.triple_day === null || r.rate?.triple_day === undefined ? '—' : DAY_NAMES[r.rate.triple_day]}</td>
              <td><a className="small" href={`/swaps?edit=${encodeURIComponent(r.scope)}`}>Edit</a></td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title={editing ? `Edit swap: ${editing.scope}` : 'Set swap'}>{editing ? <FocusHere /> : null}
        {editing ? <p className="small"><a href="/swaps">Cancel edit</a></p> : null}
        {rateForm(editing)}
      </Card>
      <Card title={`Swap-free (${free.length})`}>
        {free.length ? (
          <table className="tbl">
            <thead><tr><th>Who</th><th>Note</th><th /></tr></thead>
            <tbody>{free.map((f) => {
              const kind = f.key.startsWith('type:') ? 'type' : 'user';
              const id = f.key.slice(5);
              return (
                <tr key={f.key}>
                  <td className="small">{kind === 'type' ? `Account type: ${typeName.get(id) ?? id}` : <>Customer <a href={`/customers/${id}`}>{id.slice(0, 8)}…</a></>}</td>
                  <td className="small">{f.note || '—'}</td>
                  <td>
                    <ActionForm action={requestSwapFreeAction} className="row">
                      <input type="hidden" name="kind" value={kind} />
                      <input type="hidden" name="id" value={id} />
                      <input type="hidden" name="note" value={f.note} />
                      <input type="hidden" name="active" value="false" />
                      <input type="hidden" name="reason" value="Remove swap-free" />
                      <Submit variant="ghost">Ask to remove</Submit>
                    </ActionForm>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        ) : <p className="small">Everyone pays swap.</p>}
      </Card>
      <Card title="Make swap-free">
        <ActionForm action={requestSwapFreeAction} resetOnOk>
          <div className="grid-2">
            <SelectField label="Who" name="kind" options={[{ value: 'type', label: 'An account type' }, { value: 'user', label: 'One customer' }]} required />
            <TextField label="Account type code or customer ID" name="id" maxLength={40} required hint={`Types: ${types.all().map((t) => t.id).join(', ')}`} />
          </div>
          <TextField label="Note" name="note" maxLength={200} hint="e.g. Islamic account, approved by compliance" />
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to make swap-free</Submit>
        </ActionForm>
      </Card>
    </>
  );
}

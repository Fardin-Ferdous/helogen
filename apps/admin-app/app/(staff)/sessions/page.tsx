import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import { CATEGORIES, windowsText, inWindows, minuteOfWeek, type Category } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestSessionAction, requestHolidayAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Trading hours' };

// Trading hours (weekly windows, UTC) per market category, with optional overrides for one symbol, and market
// holidays (a whole UTC day closed). While a market is closed no trade opens or closes and no pending order fills;
// stop loss, take profit and stop out wait for the next open. Every change needs an admin's approval.
export default async function Sessions({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('pricing.edit');
  const s = (await services())!;
  const q = await searchParams;
  const [symbols, book, requests, names] = await Promise.all([
    s.query(`SELECT symbol, category FROM market_symbols ORDER BY sort_order, symbol`, []),
    s.sessions.list(true), s.staff.requests('pending'), staffNames(s),
  ]);
  const now = new Date();
  const minute = minuteOfWeek(now);
  const today = now.toISOString().slice(0, 10);
  const scopes = [
    ...CATEGORIES.map((c) => ({ scope: c as string, label: c as string })),
    ...[...book.sessions.keys()].filter((k) => !(CATEGORIES as readonly string[]).includes(k)).sort().map((k) => ({ scope: k, label: k })),
  ].map((r) => {
    const w = book.sessions.get(r.scope) ?? [[0, 10080] as [number, number]];
    return { ...r, windows: w, open: inWindows(w, minute), set: book.sessions.has(r.scope) };
  });
  const editScope = typeof q.edit === 'string' ? q.edit : undefined;
  const categoryOf = new Map(symbols.map((r) => [String(r.symbol), String(r.category)]));
  // A symbol without its own hours starts from its category's hours.
  const editing = !editScope ? undefined : scopes.find((r) => r.scope === editScope)
    ?? (categoryOf.has(editScope) ? { scope: editScope, windows: book.sessions.get(categoryOf.get(editScope)!) ?? [[0, 10080] as [number, number]] } : undefined);
  const scopeOptions = [
    ...CATEGORIES.map((c) => ({ value: c as string, label: `All ${c}` })),
    ...symbols.map((r) => ({ value: String(r.symbol), label: `${String(r.symbol)} (${r.category as Category})` })),
  ];
  const upcoming = book.holidays.filter((h) => h.active && h.day >= today);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && (r.payload.section === 'market_sessions' || r.payload.section === 'market_holidays'));
  return (
    <>
      <h1>Trading hours</h1>
      <p className="small">When each market can be traded, in UTC. While a market is closed, no trade opens or closes and pending orders wait. Stop loss, take profit and stop out also wait for the open. Every change needs an admin&apos;s approval.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.summary)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title="Weekly hours (UTC)">
        <table className="tbl">
          <thead><tr><th>Market</th><th>Open (UTC)</th><th>Now</th><th /></tr></thead>
          <tbody>{scopes.map((r) => (
            <tr key={r.scope}>
              <td><strong>{r.label}</strong><div className="small">{(CATEGORIES as readonly string[]).includes(r.scope) ? 'category' : 'one symbol (overrides its category)'}{r.set ? '' : ' · default 24/7'}</div></td>
              <td className="small nowrap">{windowsText(r.windows).split('\n').map((l) => <div key={l}>{l}</div>)}</td>
              <td><StatusPill tone={r.open ? 'success' : 'neutral'}>{r.open ? 'Open' : 'Closed'}</StatusPill></td>
              <td><a className="small" href={`/sessions?edit=${encodeURIComponent(r.scope)}`}>Edit</a></td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title={editing ? `Edit hours: ${editing.scope}` : 'Set hours'}>{editing ? <FocusHere /> : null}
        {editing ? <p className="small"><a href="/sessions">Cancel edit</a></p> : null}
        <ActionForm action={requestSessionAction} key={editing?.scope ?? 'new'} resetOnOk={!editing}>
          {editing ? <input type="hidden" name="scope" value={editing.scope} /> : <SelectField label="Market" name="scope" options={scopeOptions} required />}
          <label className="h-field"><span className="h-field__label">Open windows, one per line, like &quot;Sun 22:00 - Fri 22:00&quot; or &quot;24/7&quot; (UTC)</span>
            <textarea className="h-input h-textarea" name="windows" rows={5} maxLength={1000} defaultValue={editing ? windowsText(editing.windows) : ''} aria-label="Open windows" required /></label>
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to save hours</Submit>
        </ActionForm>
      </Card>
      <Card title={`Market holidays (${upcoming.length})`}>
        {upcoming.length ? (
          <table className="tbl">
            <thead><tr><th>Day (UTC)</th><th>Market</th><th>Name</th><th /></tr></thead>
            <tbody>{upcoming.map((h) => (
              <tr key={h.key}>
                <td className="small num">{h.day}</td>
                <td className="small">{h.scope === 'all' ? 'All markets' : h.scope}</td>
                <td className="small">{h.name}</td>
                <td>
                  <ActionForm action={requestHolidayAction} className="row">
                    <input type="hidden" name="day" value={h.day} />
                    <input type="hidden" name="scope" value={h.scope} />
                    <input type="hidden" name="name" value={h.name} />
                    <input type="hidden" name="active" value="false" />
                    <input type="hidden" name="reason" value="Remove holiday" />
                    <Submit variant="ghost">Ask to remove</Submit>
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No holidays set. Markets follow their weekly hours.</p>}
      </Card>
      <Card title="Add holiday">
        <ActionForm action={requestHolidayAction} resetOnOk>
          <div className="grid-2">
            <TextField label="Day (UTC)" name="day" type="date" min={today} required />
            <SelectField label="Market" name="scope" options={[{ value: 'all', label: 'All markets' }, ...scopeOptions]} required />
          </div>
          <TextField label="Name" name="name" maxLength={80} required hint="e.g. Christmas Day" />
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to add holiday</Submit>
        </ActionForm>
      </Card>
    </>
  );
}

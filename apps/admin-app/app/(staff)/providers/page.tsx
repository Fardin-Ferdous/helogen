import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import type { ManualProviderRow } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestProviderAction, toggleProviderAction } from '../../payment-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Payment providers' };
const dec = (m: bigint) => `${m / 100n}.${String(m % 100n).padStart(2, '0')}`;

function ProviderForm({ p }: { p: ManualProviderRow | null }) {
  const d = p?.details;
  return (
    <ActionForm action={requestProviderAction} resetOnOk={!p}>
      {p ? <input type="hidden" name="code" value={p.code} /> : null}
      <div className="grid-2">
        <SelectField label="Type" name="kind" defaultValue={p?.kind ?? 'bank'} options={[{ value: 'bank', label: 'Bank transfer' }, { value: 'ewallet', label: 'E-wallet (bKash, Nagad, …)' }]} />
        <TextField label="Name customers see" name="name" defaultValue={p?.name ?? ''} maxLength={60} required hint="E.g. Bank transfer (City Bank)" />
        <TextField label="Account name" name="accountName" defaultValue={d?.accountName ?? ''} maxLength={80} required />
        <TextField label="Account or wallet number" name="accountNumber" defaultValue={d?.accountNumber ?? ''} maxLength={40} required />
        <TextField label="Bank name (bank only)" name="bankName" defaultValue={d?.bankName ?? ''} maxLength={80} />
        <TextField label="Branch" name="branch" defaultValue={d?.branch ?? ''} maxLength={80} />
        <TextField label="SWIFT code" name="swift" defaultValue={d?.swift ?? ''} maxLength={11} />
        <TextField label="Routing number" name="routing" defaultValue={d?.routing ?? ''} maxLength={20} />
        <TextField label="Minimum deposit" name="min" defaultValue={p ? dec(p.minMinor) : '10'} inputMode="decimal" numeric required />
        <TextField label="Maximum deposit" name="max" defaultValue={p ? dec(p.maxMinor) : '10000'} inputMode="decimal" numeric required />
        <TextField label="How long it takes" name="processingTime" defaultValue={p?.processingTime ?? 'Within 2 hours'} maxLength={60} required />
      </div>
      <fieldset className="row">
        <legend className="small">Currencies of the customer&apos;s account</legend>
        {['USD', 'EUR', 'GBP'].map((c) => <label key={c} className="row"><input type="checkbox" name="currencies" value={c} defaultChecked={p ? p.currencies.includes(c) : c === 'USD'} /> {c}</label>)}
      </fieldset>
      <label className="h-field"><span className="h-field__label">Note for customers (optional)</span>
        <textarea className="h-input h-textarea" name="instructions" rows={2} maxLength={300} defaultValue={d?.instructions ?? ''} aria-label="Note for customers" /></label>
      <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
      <Submit>{p ? 'Ask to save changes' : 'Ask to add provider'}</Submit>
    </ActionForm>
  );
}

// Payment providers customers can deposit with. Bank and e-wallet transfers work now: the customer pays the company
// account and staff approve on the Deposits page. Card and other API providers need their own integration first.
export default async function Providers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('payments.settings');
  const s = (await services())!;
  const q = await searchParams;
  const [list, requests, names] = await Promise.all([s.payments.providers(), s.staff.requests('pending'), staffNames(s)]);
  const waiting = requests.filter((r) => r.kind === 'payment_settings' && r.payload.action !== 'set_address');
  const editing = typeof q.edit === 'string' ? list.find((p) => p.code === q.edit) ?? null : null;
  return (
    <>
      <h1>Payment providers</h1>
      <p className="small">Every change needs an admin&apos;s approval on the Approvals page. Customers see a provider as soon as it is approved and on.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.action).replace('_', ' ')}: {String(r.payload.name ?? list.find((p) => p.code === r.payload.code)?.name ?? r.payload.code)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title={`Providers (${list.length})`}>
        {!list.length ? <p className="small">No providers yet. Add your bank account or e-wallet below.</p> : (
          <table className="tbl">
            <thead><tr><th>Name</th><th>Pay to</th><th>Limits</th><th>State</th><th /></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.code}>
                <td><strong>{p.name}</strong><div className="small">{p.kind === 'bank' ? 'Bank transfer' : 'E-wallet'} · {p.currencies.join(', ')}</div></td>
                <td className="small">{p.details.bankName ? `${p.details.bankName} · ` : ''}{p.details.accountName}<br /><span className="num">{p.details.accountNumber}</span></td>
                <td className="small num">{money(p.minMinor, '')} – {money(p.maxMinor, '')}</td>
                <td><StatusPill tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'On' : 'Off'}</StatusPill></td>
                <td className="stack">
                  <a className="small" href={`/providers?edit=${p.code}`}>Edit</a>
                  <ActionForm action={toggleProviderAction} className="inline-form">
                    <input type="hidden" name="code" value={p.code} /><input type="hidden" name="on" value={p.enabled ? 'false' : 'true'} />
                    <TextField label="Reason" name="reason" maxLength={500} />
                    <Submit variant="secondary">{p.enabled ? 'Ask to turn off' : 'Ask to turn on'}</Submit>
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title={editing ? `Edit ${editing.name}` : 'Add a bank or e-wallet'}>{editing ? <FocusHere /> : null}
        {editing ? <p className="small"><a href="/providers">Cancel edit</a></p> : null}
        <ProviderForm key={editing?.code ?? 'new'} p={editing} />
      </Card>
      <Card title="Card payments">
        <p className="small">Card payments need a card payment company (for example Stripe, Checkout.com or SSLCommerz). Its keys go in the server vault, never in this page. Tell the team which company you sign with and it will be connected.</p>
      </Card>
    </>
  );
}

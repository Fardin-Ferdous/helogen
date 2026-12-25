import type { Metadata } from 'next';
import { Card, StatusPill, type Tone } from '@helogen/ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { findCustomers, newestCustomers, type CustomerRow } from '@/lib/queries';

export const metadata: Metadata = { title: 'Customers' };

const TONE: Record<string, Tone> = { active: 'success', locked: 'error', closed: 'neutral' };
const FILTERS = [['all', 'All'], ['active', 'Active'], ['locked', 'Locked'], ['closed', 'Closed']] as const;

function Rows({ rows }: { rows: CustomerRow[] }) {
  return (
    <table className="tbl">
      <thead><tr><th>Email</th><th>Country</th><th>Status</th><th>Since</th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.email}</td><td>{r.country}</td><td><StatusPill tone={TONE[r.status] ?? 'neutral'}>{r.status}</StatusPill></td><td>{r.createdAt}</td><td><a href={`/customers/${r.id}`}>Open →</a></td></tr>)}</tbody>
    </table>
  );
}

// Exact search for every role. Admins also see the newest customers, a page at a time, with a status filter
// (owner, 2026-12-15: control everything from the staff panel); each page they open is recorded.
export default async function Customers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('customers.view');
  const s = (await services())!;
  const sp = await searchParams;
  const q = String(sp.q ?? '').slice(0, 254);
  const rows = q ? await findCustomers(s, staff, q) : [];
  if (q) await s.staff.audit(staff.id, 'customer.search', null, { found: rows.length });
  const browse = !q && can(staff, 'customers.browse') ? await newestCustomers(s, staff, { page: sp.page, status: sp.status }) : null;
  if (browse) await s.staff.audit(staff.id, 'customer.list', null, { page: browse.page, status: browse.status, shown: browse.rows.length });
  const link = (page: number, status = browse?.status ?? 'all') => {
    const qs = new URLSearchParams({ ...(status !== 'all' ? { status } : {}), ...(page > 1 ? { page: String(page) } : {}) }).toString();
    return qs ? `/customers?${qs}` : '/customers';
  };
  return (
    <>
      <h1>Customers</h1>
      <Card>
        <form method="get" className="inline-form inline-form--wide">
          <input className="h-input" type="text" name="q" defaultValue={q} placeholder="Exact email, customer id or 8-digit account number" aria-label="Search" />
          <button className="h-btn h-btn--primary h-btn--md" type="submit">Find</button>
        </form>
        <p className="small">{can(staff, 'customers.browse') ? 'Exact matches only. Every search and every list page is recorded.' : 'Exact matches only, so nobody can browse the customer list. Every search is recorded.'}</p>
      </Card>
      {q ? <Card title={`${rows.length} found`}>{rows.length ? <Rows rows={rows} /> : <p className="small">No customer matches. Check the spelling, or try the customer id.</p>}</Card> : null}
      {browse ? (
        <Card title="Newest customers">
          <nav className="filters" aria-label="Status">
            {FILTERS.map(([k, label]) => <a key={k} href={link(1, k)} aria-current={browse.status === k ? 'page' : undefined}>{label}</a>)}
          </nav>
          {browse.rows.length ? <Rows rows={browse.rows} /> : <p className="small">{browse.page > 1 ? 'No more customers.' : 'No customers here yet.'}</p>}
          <p className="row">
            {browse.page > 1 ? <a href={link(browse.page - 1)}>← Newer</a> : null}
            <span className="small">Page {browse.page}</span>
            {browse.more ? <a href={link(browse.page + 1)}>Older →</a> : null}
          </p>
        </Card>
      ) : null}
    </>
  );
}

import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export const metadata: Metadata = { title: 'Website content' };
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
const SECTION_NAMES: Record<string, string> = {
  brand: 'Brand & company name', help: 'Help centre articles', auth: 'Sign in & sign up', nav: 'Menu', kyc: 'Verification (NID)', sec: 'Security',
  acc: 'Trading accounts', dep: 'Deposit', wd: 'Withdrawal', tr: 'Transfer', err: 'Error messages', msg: 'Messages', sup: 'Support', home: 'Home',
  an: 'Analytics & news', event: 'Sign-in history', field: 'Form labels', hist: 'Transaction history', mkt: 'Markets', money: 'Money', nf: 'Page not found',
  pay: 'Payment page', pf: 'Performance', pill: 'Status labels', price: 'Prices', pt: 'Partner area', pw: 'Password rules', ref: 'Invite friends',
  soc: 'Copy trading', state: 'Loading & empty states', table: 'Tables', top: 'Top bar', button: 'Buttons',
  fw: 'Funding wallet', ht: 'Helogen Trade terminal', legal: 'Legal pages', lm: 'Home: live market view', mk: 'Partner marketing',
  notice: 'Announcements', ord: 'Order history', set: 'Settings', space: 'Accounts page header', st: 'Home page sections',
  tc: 'Trade button', term: 'Terminal page', wallet: 'MetaMask wallet',
};

export default async function ContentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('content.edit');
  const s = (await services())!;
  const q = await searchParams;
  const search = one(q.q)?.slice(0, 80) ?? '';
  const changedOnly = one(q.changed) === '1';
  const sections = s.content.sections();
  const section = search || changedOnly ? undefined : (one(q.section) && sections.some((x) => x.name === one(q.section)) ? one(q.section) : 'brand');
  const rows = await s.content.list({ section, q: search, changedOnly });
  const shown = rows.slice(0, 300);
  return (
    <>
      <h1>Website content</h1>
      <p className="small">Every text customers see, in English and Bangla, and every help article. Changes go live on the customer site within a few seconds. Use {'{company}'}, {'{site}'} or {'{admin}'} to insert the brand names anywhere.</p>
      <Card>
        <form method="get" className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <input className="h-input" type="search" name="q" defaultValue={search} placeholder="Search any text or key" aria-label="Search" maxLength={80} style={{ minInlineSize: 260 }} />
          <label className="check"><input type="checkbox" name="changed" value="1" defaultChecked={changedOnly} /> <span>Changed only</span></label>
          <button type="submit" className="h-btn h-btn--secondary h-btn--md">Show</button>
          {search || changedOnly ? <a className="link small" href="/content">Clear</a> : null}
        </form>
      </Card>
      <div className="side-grid">
        <Card title="Sections">
          <ul className="list">
            {[...sections].sort((a, b) => (SECTION_NAMES[a.name] ?? a.name).localeCompare(SECTION_NAMES[b.name] ?? b.name)).map((x) => (
              <li key={x.name}><a href={`/content?section=${x.name}`} aria-current={x.name === section ? 'page' : undefined}>{x.name === section ? <strong>{SECTION_NAMES[x.name] ?? x.name}</strong> : SECTION_NAMES[x.name] ?? x.name}</a><span className="small">{x.count}</span></li>
            ))}
          </ul>
        </Card>
        <Card title={search ? `Results for "${search}" (${rows.length})` : changedOnly ? `Changed texts (${rows.length})` : `${SECTION_NAMES[section!] ?? section} (${rows.length})`}>
          {!rows.length ? <p className="small">Nothing found.</p> : (
            <table className="tbl">
              <thead><tr><th>Text</th><th>English</th><th>Bangla</th><th /></tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.key}>
                  <td className="small"><code>{r.key}</code>{r.en.current !== null || r.bn.current !== null ? <> <StatusPill tone="info">changed</StatusPill></> : null}</td>
                  <td className="small">{(r.en.current ?? r.en.shipped).slice(0, 140)}</td>
                  <td className="small">{(r.bn.current ?? r.bn.shipped).slice(0, 140)}</td>
                  <td><a href={`/content/edit?key=${encodeURIComponent(r.key)}`}>Edit →</a></td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {rows.length > shown.length ? <p className="small">Showing the first {shown.length}. Search to narrow down.</p> : null}
        </Card>
      </div>
    </>
  );
}

import type { Metadata } from 'next';
import { requireStaff } from '@/lib/session';
import { overview, type WorkQueue, type Sum } from '@/lib/overview';
import { money } from '@/lib/queries';
import './overview.css';

export const metadata: Metadata = { title: 'Overview' };

// The staff panel's home (owner, 2026-12-15), laid out like the trader dashboard: what waits for this person first,
// then today's money, trading, new customers and system health. Each block shows only for the roles whose pages it
// links to; every number links to the page that works it.
const day = (d: Date) => d.toISOString().slice(0, 10);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const STATUS: Record<string, string> = { active: 'ov-dot--ok', locked: 'ov-dot--bad', closed: 'ov-dot--off' };

function Queue({ q }: { q: WorkQueue }) {
  const tone = q.urgent ? 'ov-dot--bad' : q.count ? '' : 'ov-dot--ok';
  return (
    <a className="ov-q" href={q.href} data-busy={q.count ? 'true' : 'false'}>
      <span className="ov-q__label">{q.label}</span>
      <span className="ov-q__count">{q.count.toLocaleString('en')}</span>
      <span className={`ov-dot ${tone}`}>{q.note ?? (q.count ? 'Waiting' : 'All clear')}</span>
    </a>
  );
}

function Sums({ rows, sign, empty }: { rows: Sum[]; sign: '+' | '−'; empty: string }) {
  if (!rows.length) return <p className="ov-empty">{empty}</p>;
  return (
    <ul className="ov-list">
      {rows.map((r) => (
        <li key={r.currency} className="ov-row">
          <span className="ov-row__main"><span>{r.currency}</span><span className="ov-sub">{count(r.count, sign === '+' ? 'deposit' : 'withdrawal')}</span></span>
          <span className={`ov-row__end${sign === '+' ? ' ov-in' : ''}`}>{sign} {money(r.minor, r.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function Overview() {
  const { staff } = await requireStaff();
  const o = await overview(staff);
  const waiting = o.queues.reduce((n, q) => n + q.count, 0);
  return (
    <div className="ov">
      <header className="ov-head">
        <h1>Hello, {staff.name}</h1>
        <p>
          {waiting ? `${count(waiting, 'item')} waiting in your work.` : 'Nothing is waiting for you right now.'}
          {o.mine ? ` ${count(o.mine, 'request')} of yours ${o.mine === 1 ? 'waits' : 'wait'} for an admin.` : ''}
        </p>
      </header>

      <section className="ov-sec" aria-labelledby="ov-work">
        <div className="ov-sec__head">
          <h2 id="ov-work">Your work</h2>
          {o.mine ? <a className="ov-link" href="/approvals">Your requests →</a> : null}
        </div>
        {o.queues.length ? (
          <div className="ov-queues">{o.queues.map((q) => <Queue key={q.key} q={q} />)}</div>
        ) : <p className="ov-card ov-empty">Your role has no work queues. Use the menu to open a page.</p>}
      </section>

      <div className="ov-grid">
        {o.money ? (
          <section className="ov-sec" aria-labelledby="ov-money">
            <div className="ov-sec__head"><h2 id="ov-money">Money today</h2><a className="ov-link" href="/money-report">Money report →</a></div>
            <div className="ov-card">
              <h3 className="ov-h3">In: confirmed deposits</h3>
              <Sums rows={o.money.in} sign="+" empty="No deposits confirmed yet today." />
              <hr className="ov-divider" />
              <h3 className="ov-h3">Out: paid withdrawals</h3>
              <Sums rows={o.money.out} sign="−" empty="No withdrawals paid yet today." />
              <p className="ov-foot">New today: {count(o.money.depositRequests, 'deposit request')}, {count(o.money.withdrawalRequests, 'withdrawal request')}. Times are UTC.</p>
            </div>
          </section>
        ) : null}

        {o.trading ? (
          <section className="ov-sec" aria-labelledby="ov-trading">
            <div className="ov-sec__head"><h2 id="ov-trading">Trading now</h2><a className="ov-link" href="/positions">Open trades →</a></div>
            <div className="ov-card">
              <dl className="ov-stats">
                <div className="ov-stat"><dt>Open trades</dt><dd>{o.trading.open.toLocaleString('en')}</dd></div>
                <div className="ov-stat"><dt>Accounts trading</dt><dd>{o.trading.accounts.toLocaleString('en')}</dd></div>
                <div className="ov-stat"><dt>Open lots</dt><dd>{o.trading.lots.toLocaleString('en', { maximumFractionDigits: 2 })}</dd></div>
                <div className="ov-stat"><dt>Buy / sell</dt><dd>{o.trading.buys} / {o.trading.open - o.trading.buys}</dd></div>
                <div className="ov-stat"><dt>Closed today</dt><dd>{o.trading.closedToday.toLocaleString('en')}</dd></div>
              </dl>
              <hr className="ov-divider" />
              <p className="ov-line">
                <span className={`ov-dot ${o.market.paused ? 'ov-dot--bad' : 'ov-dot--ok'}`}>{o.market.paused ? 'Trading is paused' : 'Trading is on'}</span>
                {o.market.reason ? <span className="ov-sub">{o.market.reason}</span> : null}
                <a className="ov-link" href="/exposure">Exposure →</a>
              </p>
            </div>
          </section>
        ) : null}

        {o.customers ? (
          <section className="ov-sec" aria-labelledby="ov-customers">
            <div className="ov-sec__head"><h2 id="ov-customers">New customers</h2><a className="ov-link" href="/customers">Customers →</a></div>
            <div className="ov-card">
              <dl className="ov-stats">
                <div className="ov-stat"><dt>Today</dt><dd>{o.customers.today.toLocaleString('en')}</dd></div>
                <div className="ov-stat"><dt>Last 7 days</dt><dd>{o.customers.week.toLocaleString('en')}</dd></div>
                <div className="ov-stat"><dt>All customers</dt><dd>{o.customers.total.toLocaleString('en')}</dd></div>
              </dl>
              <hr className="ov-divider" />
              {o.customers.newest.length ? (
                <ul className="ov-list">
                  {o.customers.newest.map((c) => (
                    <li key={c.id} className="ov-row">
                      <span className="ov-row__main"><a href={`/customers/${c.id}`}>{c.label}</a><span className="ov-sub">{c.country} · joined {day(c.createdAt)}</span></span>
                      <span className={`ov-dot ${STATUS[c.status] ?? ''}`}>{c.status}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="ov-empty">No customers yet.</p>}
            </div>
          </section>
        ) : null}

        <section className="ov-sec" aria-labelledby="ov-system">
          <div className="ov-sec__head"><h2 id="ov-system">System</h2>{o.switchesLink ? <a className="ov-link" href="/switches">Emergency switches →</a> : null}</div>
          <div className="ov-card">
            <ul className="ov-list">
              {o.switches.length ? o.switches.map((x) => (
                <li key={x.key} className="ov-row">
                  <span className="ov-row__main"><span>{x.label}</span>{x.until ? <span className="ov-sub">until {x.until.toISOString().slice(0, 16).replace('T', ' ')} UTC</span> : null}</span>
                  <span className="ov-dot ov-dot--bad">On</span>
                </li>
              )) : (
                <li className="ov-row"><span className="ov-row__main"><span>Emergency switches</span><span className="ov-sub">Deposits, withdrawals, transfers and copy trading run normally.</span></span><span className="ov-dot ov-dot--ok">All normal</span></li>
              )}
              <li className="ov-row">
                <span className="ov-row__main"><span>Customer trading</span>{o.market.reason ? <span className="ov-sub">{o.market.reason}</span> : <span className="ov-sub">Set on the Markets page.</span>}</span>
                <span className={`ov-dot ${o.market.paused ? 'ov-dot--bad' : 'ov-dot--ok'}`}>{o.market.paused ? 'Paused' : 'On'}</span>
              </li>
              {o.audit ? (
                <li className="ov-row">
                  <span className="ov-row__main"><a href="/audit">Audit log</a><span className="ov-sub">{o.audit.rows.toLocaleString('en')} entries, each sealed to the one before</span></span>
                  <span className={`ov-dot ${o.audit.brokenAt === null ? 'ov-dot--ok' : 'ov-dot--bad'}`}>{o.audit.brokenAt === null ? 'Intact' : `Broken at entry ${o.audit.brokenAt}`}</span>
                </li>
              ) : null}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}

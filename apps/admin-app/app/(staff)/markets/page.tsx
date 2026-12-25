import type { Metadata } from 'next';
import { Card, StatusPill, TextField, Banner } from '@helogen/ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { LiveRefresh } from '../../components/live-refresh';
import { quickSymbolAction, tradingPauseAction, marketLimitsAction } from '../../market-actions';

export const metadata: Metadata = { title: 'Markets & prices' };
const MODE: Record<string, string> = { open: 'Open', close_only: 'Close only', paused: 'Paused' };
const ago = (ts: number | null) => (ts === null ? 'never' : `${Math.max(0, Math.round((Date.now() - ts) / 1000))} s ago`);

export default async function Markets() {
  const { staff } = await requireStaff('markets.pause');
  const s = (await services())!;
  const edit = can(staff, 'markets.edit');
  const snap = await s.market.feed.staffSnapshot();
  const st = await s.market.config.state();
  const quotes = new Map(snap.quotes.map((q) => [q.symbol, q]));
  return (
    <>
      <LiveRefresh />
      <h1>Markets &amp; prices</h1>
      <p className="small">Customer prices = provider price, bid rounded down and ask rounded up, plus your markup (in points). Changes reach the customer site within a few seconds. Every change is kept in the history and the audit log.</p>
      {!snap.settingsOk ? <Banner tone="error" title="The market settings cannot be read. Trading counts as paused." /> : null}

      <div className="grid-2">
        <Card title="Trading">
          {snap.tradingPaused
            ? <p><StatusPill tone="error">All trading paused</StatusPill> <span className="small">Reason: {snap.pauseReason}</span></p>
            : <p><StatusPill tone="success">Trading open</StatusPill></p>}
          <ActionForm action={tradingPauseAction} className="stack" resetOnOk>
            <input type="hidden" name="pause" value={snap.tradingPaused ? 'false' : 'true'} />
            {snap.tradingPaused ? null : <TextField label="Reason (customers see only “Trading is paused”)" name="reason" maxLength={300} />}
            <Submit variant={snap.tradingPaused ? 'primary' : 'danger'}>{snap.tradingPaused ? 'Resume all trading' : 'Pause all trading'}</Submit>
          </ActionForm>
        </Card>
        <Card title="Price providers">
          <table className="tbl"><thead><tr><th>Provider</th><th>State</th><th>Last price</th></tr></thead>
            <tbody>{snap.providers.map((p) => (
              <tr key={p.id}>
                <td>{p.label} {p.live ? <StatusPill tone="success">Live</StatusPill> : <StatusPill tone="neutral">Demo — development only</StatusPill>}</td>
                <td>{!p.used ? <span className="small">Not used</span> : p.breaker === 'closed' && !p.lastError ? <StatusPill tone="success">OK</StatusPill> : <StatusPill tone="error">{p.breaker === 'open' ? 'Not answering (paused 10 s)' : 'Problem'}</StatusPill>}
                  {p.lastError ? <div className="small">{p.lastError}</div> : null}</td>
                <td className="small">{ago(p.lastOk)}</td>
              </tr>
            ))}</tbody></table>
          <p className="small">All sources are free and need no key. Forex, gold and oil markets close at the weekend; trading follows Trading hours.</p>
        </Card>
      </div>

      <Card title={`Symbols (${st.symbols.length})`}>
        {edit ? <p><a className="h-btn h-btn--primary h-btn--md" href="/markets/edit?new=1">Add symbol</a></p> : null}
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>Symbol</th><th>Source</th><th>Provider bid / ask</th><th>Customer sell / buy</th><th>Spread</th><th>Markup</th><th>Shown</th><th>Trading</th>{edit ? <th /> : null}</tr></thead>
            <tbody>{st.symbols.map((c) => {
              const q = quotes.get(c.symbol);
              return (
                <tr key={c.symbol}>
                  <td><strong>{c.symbol}</strong><div className="small">{c.name}</div></td>
                  <td className="small">{c.provider} · {c.sourceSymbol}</td>
                  <td className="small num">{q ? `${q.rawBid} / ${q.rawAsk}` : '—'}</td>
                  <td className="num">{q ? <>{q.bid} / {q.ask}{q.stale ? <> <StatusPill tone="pending">Delayed</StatusPill></> : null}</> : <StatusPill tone="error">No price</StatusPill>}</td>
                  <td className="num">{q ? q.spread : '—'}</td>
                  <td className="num">{c.markupPoints}{c.minSpreadPoints ? <div className="small">min {c.minSpreadPoints}</div> : null}</td>
                  <td>{edit ? (
                    <ActionForm action={quickSymbolAction} className="inline-form">
                      <input type="hidden" name="symbol" value={c.symbol} /><input type="hidden" name="enabled" value={c.enabled ? 'false' : 'true'} />
                      {c.enabled ? <StatusPill tone="success">On</StatusPill> : <StatusPill tone="neutral">Off</StatusPill>}
                      <Submit variant="ghost">{c.enabled ? 'Hide' : 'Show'}</Submit>
                    </ActionForm>
                  ) : c.enabled ? 'On' : 'Off'}</td>
                  <td>{edit ? (
                    <ActionForm action={quickSymbolAction} className="inline-form">
                      <input type="hidden" name="symbol" value={c.symbol} />
                      <select className="h-input h-select" name="tradeMode" defaultValue={c.tradeMode} aria-label={`Trading for ${c.symbol}`}>
                        {Object.entries(MODE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                      <Submit variant="secondary">Set</Submit>
                    </ActionForm>
                  ) : MODE[c.tradeMode]}</td>
                  {edit ? <td><a href={`/markets/edit?symbol=${encodeURIComponent(c.symbol)}`}>Edit</a></td> : null}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </Card>

      {edit ? (
        <Card title="Price safety limits">
          <ActionForm action={marketLimitsAction} className="inline-form">
            <TextField label="Delay limit (ms) — older prices count as delayed and cannot be traded" name="staleAfterMs" defaultValue={String(snap.staleAfterMs)} inputMode="numeric" numeric />
            <TextField label="Jump limit (basis points) — a bigger move in one tick is ignored until seen 3 times" name="maxJumpBp" defaultValue={String(snap.maxJumpBp)} inputMode="numeric" numeric />
            <Submit variant="secondary">Save limits</Submit>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}

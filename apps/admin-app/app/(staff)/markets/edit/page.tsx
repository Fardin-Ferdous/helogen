import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, Banner, TextField, SelectField } from '@helogen/ui';
import { CATEGORIES, TRADE_MODES, type SymbolConfig } from '@helogen/market';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../../components/forms';
import { saveSymbolAction } from '../../../market-actions';

export const metadata: Metadata = { title: 'Edit symbol' };
const MODE: Record<string, string> = { open: 'Open — customers can open and close trades', close_only: 'Close only — no new trades', paused: 'Paused — no trading' };
const BLANK: SymbolConfig = { symbol: '', name: '', category: 'crypto', provider: 'binance', sourceSymbol: '', digits: 2, markupPoints: 0, minSpreadPoints: 0, enabled: false, tradeMode: 'open', sortOrder: 500 };

export default async function EditSymbol({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('markets.edit');
  const s = (await services())!;
  const q = await searchParams;
  const isNew = q.new === '1';
  const code = typeof q.symbol === 'string' ? q.symbol.slice(0, 12).toUpperCase() : '';
  const cur = isNew ? BLANK : await s.market.config.get(code);
  if (!cur) notFound();
  const [history, snap] = await Promise.all([isNew ? [] : s.market.config.history(cur.symbol, 30), s.market.feed.staffSnapshot()]);
  const live = snap.quotes.find((x) => x.symbol === cur.symbol);
  const names = new Map((await s.query(`SELECT id, name FROM staff_users WHERE id = ANY($1::uuid[])`, [[...new Set(history.map((h) => h.staffId))]])).map((r) => [String(r.id), String(r.name)]));
  const diff = (o: Record<string, unknown> | null, n: Record<string, unknown>) => !o ? 'added' : Object.keys(n).filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k])).map((k) => `${k}: ${String(o[k])} → ${String(n[k])}`).join(', ');
  return (
    <>
      <a className="small" href="/markets">← Markets &amp; prices</a>
      <h1>{isNew ? 'Add symbol' : cur.symbol}</h1>
      {q.saved ? <Banner tone="success" title="Saved. The customer site follows within a few seconds." /> : null}
      {live ? <p className="small">Now: provider {live.rawBid} / {live.rawAsk} → customers {live.bid} / {live.ask} (spread {live.spread} points{live.stale ? ', delayed' : ''}).</p> : null}
      <Card title="Settings">
        <ActionForm action={saveSymbolAction}>
          <input type="hidden" name="mode" value={isNew ? 'add' : 'edit'} />
          <div className="grid-2">
            {isNew ? <TextField label="Symbol customers see (e.g. AVAXUSD)" name="symbol" defaultValue="" maxLength={12} required /> : <input type="hidden" name="symbol" value={cur.symbol} />}
            <TextField label="Name" name="name" defaultValue={cur.name} maxLength={60} required />
            <SelectField label="Category" name="category" defaultValue={cur.category} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
            <SelectField label="Price provider" name="provider" defaultValue={cur.provider} options={s.market.config.providers.map((p) => ({ value: p, label: p }))} />
            <TextField label="Provider symbol (e.g. AVAXUSDT on Binance)" name="sourceSymbol" defaultValue={cur.sourceSymbol} maxLength={20} required hint="Checked with the provider before saving." />
            <TextField label="Digits after the dot" name="digits" defaultValue={String(cur.digits)} inputMode="numeric" numeric />
            <TextField label="Markup (points, added to the spread)" name="markupPoints" defaultValue={String(cur.markupPoints)} inputMode="numeric" numeric hint="Half lowers the sell price, half raises the buy price. 1 point = the last digit." />
            <TextField label="Minimum spread (points)" name="minSpreadPoints" defaultValue={String(cur.minSpreadPoints)} inputMode="numeric" numeric />
            <SelectField label="Trading" name="tradeMode" defaultValue={cur.tradeMode} options={TRADE_MODES.map((m) => ({ value: m, label: MODE[m]! }))} />
            <TextField label="Order in the list" name="sortOrder" defaultValue={String(cur.sortOrder)} inputMode="numeric" numeric />
          </div>
          <label className="row"><input type="checkbox" name="enabled" defaultChecked={cur.enabled} /> Show to customers</label>
          <TextField label="Reason (kept in the history)" name="reason" maxLength={300} />
          <Submit>{isNew ? 'Add symbol' : 'Save and publish'}</Submit>
        </ActionForm>
      </Card>
      {!isNew ? (
        <Card title="History">
          {!history.length ? <p className="small">Never changed.</p> : (
            <table className="tbl">
              <thead><tr><th>When (UTC)</th><th>Who</th><th>Change</th><th>Reason</th></tr></thead>
              <tbody>{history.map((h) => (
                <tr key={h.id}><td className="small nowrap">{h.at.toISOString().slice(0, 16).replace('T', ' ')}</td><td className="small">{names.get(h.staffId) ?? '—'}</td>
                  <td className="small">{diff(h.oldRow, h.newRow)}</td><td className="small">{h.reason ?? ''}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      ) : null}
    </>
  );
}

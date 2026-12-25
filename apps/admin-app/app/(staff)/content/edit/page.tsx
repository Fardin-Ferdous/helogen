import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, Banner, fillText } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { liveContent } from '@/lib/content';
import { ActionForm, Submit } from '../../../components/forms';
import { saveContentAction, resetContentAction } from '../../../content-actions';

export const metadata: Metadata = { title: 'Edit text' };

export default async function EditContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('content.edit');
  const s = (await services())!;
  const q = await searchParams;
  const key = typeof q.key === 'string' ? q.key.slice(0, 120) : '';
  const shippedEn = s.content.shipped('en', key);
  if (shippedEn === null) notFound();
  const shippedBn = s.content.shipped('bn', key) ?? '';
  const [rowEn, rowBn, history] = await Promise.all([s.content.row('en', key), s.content.row('bn', key), s.content.history(key, 20)]);
  await liveContent();
  const body = key.startsWith('kb.') && key.endsWith('.body');
  const names = new Map((await s.query(`SELECT id, name FROM staff_users WHERE id = ANY($1::uuid[])`, [[...new Set(history.map((h) => h.staffId))]])).map((r) => [String(r.id), String(r.name)]));
  const ph = [...new Set([...shippedEn.matchAll(/\{(\w+)\}/g)].map((m) => `{${m[1]}}`))];
  const field = (locale: 'en' | 'bn', current: string) => body
    ? <textarea className="h-input" name={`value_${locale}`} defaultValue={current} rows={10} maxLength={4000} aria-label={locale === 'en' ? 'English' : 'Bangla'} style={{ inlineSize: '100%' }} />
    : <textarea className="h-input" name={`value_${locale}`} defaultValue={current} rows={3} maxLength={2000} aria-label={locale === 'en' ? 'English' : 'Bangla'} style={{ inlineSize: '100%' }} />;
  return (
    <>
      <a className="small" href="/content">← Website content</a>
      <h1><code>{key}</code></h1>
      {q.saved ? <Banner tone="success" title="Saved. The customer site shows it within a few seconds." /> : null}
      {q.reset ? <Banner tone="info" title="Put back to the original text." /> : null}
      <p className="small">{ph.length ? <>This text must keep: <strong>{ph.join(' ')}</strong>. </> : null}Brand names: {'{company}'}, {'{site}'}, {'{admin}'}. {body ? 'Separate paragraphs with an empty line.' : 'One line only.'} No {'<'} {'>'} characters.</p>
      <Card title="Edit">
        <ActionForm action={saveContentAction}>
          <input type="hidden" name="key" value={key} />
          <div className="grid-2">
            <div className="stack">
              <strong>English</strong>
              {field('en', rowEn?.value ?? shippedEn)}
              <span className="small">Customers see: {fillText('en', rowEn?.value ?? shippedEn).slice(0, 300)}</span>
            </div>
            <div className="stack">
              <strong>Bangla</strong>
              {field('bn', rowBn?.value ?? shippedBn)}
              <span className="small">Customers see: {fillText('bn', rowBn?.value ?? shippedBn).slice(0, 300)}</span>
            </div>
          </div>
          <Submit>Save and publish</Submit>
        </ActionForm>
      </Card>
      <div className="grid-2">
        <Card title="Original text">
          <p className="small"><strong>English:</strong> {shippedEn}</p>
          <p className="small"><strong>Bangla:</strong> {shippedBn}</p>
          <div className="row">
            {rowEn ? <form action={resetContentAction}><input type="hidden" name="key" value={key} /><input type="hidden" name="locale" value="en" /><button className="h-btn h-btn--secondary h-btn--md" type="submit">Put back English</button></form> : null}
            {rowBn ? <form action={resetContentAction}><input type="hidden" name="key" value={key} /><input type="hidden" name="locale" value="bn" /><button className="h-btn h-btn--secondary h-btn--md" type="submit">Put back Bangla</button></form> : null}
          </div>
        </Card>
        <Card title="History">
          {!history.length ? <p className="small">Never changed.</p> : (
            <table className="tbl">
              <thead><tr><th>When</th><th>Who</th><th>Lang</th><th>New text</th></tr></thead>
              <tbody>{history.map((h) => (
                <tr key={h.id}><td className="small nowrap">{h.at.toISOString().slice(0, 16).replace('T', ' ')}</td><td className="small">{names.get(h.staffId) ?? '—'}</td>
                  <td className="small">{h.locale}</td><td className="small">{h.newValue === null ? <em>put back to original</em> : h.newValue.slice(0, 120)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

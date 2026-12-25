import type { Metadata } from 'next';
import { Card, TextField } from '@helogen/ui';
import { TEMPLATES, TEMPLATE_KEYS, LOCALES, templateDef, wordingRows, queueSummary, failedMessages, SMS_MAX, BODY_MAX, type Channel, type Locale } from '@helogen/notify';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { requestWordingAction, retryNotificationAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Customer messages' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const LANG: Record<Locale, string> = { en: 'English', bn: 'Bangla' };
const CH: Record<Channel, string> = { email: 'Email', sms: 'SMS' };

// Customer messages (Step 17): the email and SMS queue, failed messages (send again), and the wording of every
// message. Wording changes need an admin's approval; links and HTML are refused (links come only from the system).
export default async function Notifications({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('content.edit');
  const s = (await services())!;
  const q = await searchParams;
  const [summary, failed, rows, requests] = await Promise.all([queueSummary(s.query), failedMessages(s.query, 50), wordingRows(s.query), s.staff.requests('pending')]);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'notification_templates');
  const custom = new Map(rows.map((r) => [r.scope, r]));
  const key = typeof q.edit === 'string' ? q.edit : '';
  const channel: Channel = q.channel === 'sms' ? 'sms' : 'email';
  const locale: Locale = q.locale === 'bn' ? 'bn' : 'en';
  const def = templateDef(key);
  const editing = def && (channel === 'email' || def.sms) ? def : null;
  const builtIn: { subject?: string; body: string } | undefined = editing ? (channel === 'email' ? editing.email[locale] : editing.sms![locale]) : undefined;
  const current = editing ? custom.get(`${key}:${channel}:${locale}`) : undefined;
  return (
    <>
      <h1>Customer messages</h1>
      <p className="small">Emails and SMS the system sends. Failed ones are tried again for about 4 hours, then listed here.</p>
      <Card title="Queue">
        <table className="tbl">
          <thead><tr><th>Channel</th><th>Waiting</th><th>Failed</th><th>Sent in 24 hours</th></tr></thead>
          <tbody>{summary.map((x) => <tr key={x.kind}><td>{CH[x.kind]}</td><td className="num">{x.waiting}</td><td className="num">{x.failed}</td><td className="num">{x.sentToday}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Failed messages">
        {failed.length === 0 ? <p className="small">No failed messages.</p> : (
          <table className="tbl">
            <thead><tr><th>Failed</th><th>Channel</th><th>Message</th><th>Tries</th><th>Why</th><th /></tr></thead>
            <tbody>{failed.map((m) => (
              <tr key={m.id}>
                <td className="small nowrap">{when(m.failedAt)}</td><td>{CH[m.kind]}</td><td>{templateDef(m.template)?.purpose ?? m.template}</td>
                <td className="num">{m.attempts}</td><td className="small">{m.reason ?? '—'}</td>
                <td><ActionForm action={retryNotificationAction} className="inline-form"><input type="hidden" name="id" value={m.id} /><Submit variant="secondary">Send again</Submit></ActionForm></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Wording">
        <table className="tbl">
          <thead><tr><th>Message</th><th>Email</th><th>SMS</th></tr></thead>
          <tbody>{TEMPLATE_KEYS.map((k) => {
            const d = TEMPLATES[k] as (typeof TEMPLATES)[keyof typeof TEMPLATES] & { sms?: unknown };
            const cell = (ch: Channel) => LOCALES.map((l) => (
              <span key={l}>{l === 'bn' ? ' · ' : ''}<a href={`/notifications?edit=${k}&channel=${ch}&locale=${l}`}>{LANG[l]}</a>{custom.has(`${k}:${ch}:${l}`) ? <span className="small"> (changed)</span> : null}</span>
            ));
            return <tr key={k}><td>{d.purpose}</td><td>{cell('email')}</td><td>{d.sms ? cell('sms') : <span className="small">—</span>}</td></tr>;
          })}</tbody>
        </table>
        {waiting.length ? <p className="small">Waiting for approval: {waiting.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
      </Card>
      {editing && builtIn ? (
        <Card title={`${editing.purpose}: ${CH[channel]}, ${LANG[locale]}`}><FocusHere />
          <p className="small">
            {editing.vars.length ? <>You can use {editing.vars.map((v) => `{{${v}}}`).join(', ')}{editing.need.length ? <>; keep {editing.need.map((v) => `{{${v}}}`).join(', ')}</> : null}. </> : 'This message has no placeholders. '}
            No links, web addresses or HTML.{channel === 'sms' ? ` Up to ${SMS_MAX} characters.` : ''}
            {current ? ` Changed ${when(current.updatedAt)}.` : ' Built-in wording in use.'}
          </p>
          <ActionForm action={requestWordingAction} key={`${key}:${channel}:${locale}`}>
            <input type="hidden" name="template" value={key} /><input type="hidden" name="channel" value={channel} /><input type="hidden" name="locale" value={locale} />
            {channel === 'email' ? <TextField label="Subject" name="subject" defaultValue={current?.subject ?? builtIn.subject ?? ''} maxLength={150} required /> : null}
            <label className="h-field"><span className="h-field__label">Message</span>
              <textarea className="h-input h-textarea" name="body" rows={channel === 'sms' ? 3 : 8} maxLength={channel === 'sms' ? SMS_MAX : BODY_MAX} defaultValue={current?.body ?? builtIn.body} aria-label="Message" required /></label>
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save wording</Submit>
          </ActionForm>
          {current ? (
            <ActionForm action={requestWordingAction}>
              <input type="hidden" name="template" value={key} /><input type="hidden" name="channel" value={channel} /><input type="hidden" name="locale" value={locale} /><input type="hidden" name="reset" value="1" />
              <TextField label="Reason to go back to the built-in wording" name="reason" maxLength={500} required />
              <Submit variant="secondary">Ask to use built-in wording</Submit>
            </ActionForm>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

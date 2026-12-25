/**
 * Staff wording for customer messages (Step 17): a admin-approved settings section ('notification_templates'), checked
 * here and again by the database (settings_change_check). Rows are never deleted: "use the built-in wording" writes
 * the built-in text as the row.
 */
import type { Query } from '@helogen/identity';
import { checkWording, templateDef, LOCALES, type Channel, type Locale } from './templates.ts';

export interface WordingRow { scope: string; template: string; channel: Channel; locale: Locale; subject: string | null; body: string; updatedAt: Date }

const LOCALE_NAMES: Record<Locale, string> = { en: 'English', bn: 'Bangla' };

export async function wordingRows(q: Query): Promise<WordingRow[]> {
  return (await q(`SELECT scope, subject, body, updated_at FROM notification_templates ORDER BY scope`, [])).map((r) => {
    const [template, channel, locale] = String(r.scope).split(':') as [string, Channel, Locale];
    return { scope: String(r.scope), template, channel, locale, subject: r.subject == null ? null : String(r.subject), body: String(r.body), updatedAt: new Date(String(r.updated_at)) };
  });
}

export function notificationSections(q: Query) {
  return {
    notification_templates: {
      async clean(raw: Record<string, unknown>) {
        const template = String(raw.template ?? ''), channel = String(raw.channel ?? '') as Channel, locale = String(raw.locale ?? '') as Locale;
        const def = templateDef(template);
        if (!def || (channel !== 'email' && channel !== 'sms') || !(LOCALES as readonly string[]).includes(locale)) return 'Choose a message, channel and language.';
        if (channel === 'sms' && !def.sms) return 'This message is not sent by SMS.';
        const builtIn: { subject?: string; body: string } = channel === 'email' ? def.email[locale] : def.sms![locale];
        const reset = raw.reset === true || raw.reset === '1';
        const subject = channel === 'email' ? (reset ? builtIn.subject! : String(raw.subject ?? '').trim()) : null;
        const body = reset ? builtIn.body : String(raw.body ?? '').replace(/\r\n/g, '\n').trim();
        const bad = checkWording(template, channel, { subject, body });
        if (bad) return bad;
        const scope = `${template}:${channel}:${locale}`;
        const before = (await q(`SELECT subject, body FROM notification_templates WHERE scope = $1`, [scope]))[0];
        const current = before ? { subject: before.subject == null ? null : String(before.subject), body: String(before.body) } : { subject: channel === 'email' ? builtIn.subject! : null, body: builtIn.body };
        if (current.subject === subject && current.body === body) return 'Nothing changed.';
        return { rows: [{ scope, subject, body } as Record<string, unknown>], summary: `Message "${def.purpose}" (${channel === 'email' ? 'email' : 'SMS'}, ${LOCALE_NAMES[locale]}): ${reset ? 'back to the built-in wording' : 'new wording'}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const v = [r.scope, r.subject, r.body, requestId];
        const upd = await q(`UPDATE notification_templates SET subject = $2, body = $3, request_id = $4 WHERE scope = $1 RETURNING scope`, v);
        if (!upd.length) await q(`INSERT INTO notification_templates (scope, subject, body, request_id) VALUES ($1, $2, $3, $4)`, v);
        return { template: r.scope };
      },
    },
  };
}

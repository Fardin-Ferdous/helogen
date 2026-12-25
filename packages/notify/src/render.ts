/**
 * Turns a template and its values into the message that is sent. Values are the system's own (amounts, links,
 * device names); they are HTML-encoded in email and stripped of control characters everywhere. A link value is
 * shown as a link only when it points to the site's own address.
 */
import { templateDef, checkWording, placeholders, SMS_MAX, type Channel, type Locale, type TemplateText } from './templates.ts';

export interface Rendered { subject: string; text: string; html: string }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const clean = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 500);

export class RenderError extends Error {}

/** Staff wording (when set and still valid) else the built-in wording. Wording that no longer passes the checks is not used. */
export function pickWording(key: string, channel: Channel, locale: Locale, override?: TemplateText | null): TemplateText {
  const def = templateDef(key);
  if (!def) throw new RenderError('unknown template');
  const builtIn = channel === 'email' ? def.email[locale] : def.sms?.[locale];
  if (!builtIn) throw new RenderError('no SMS for this template');
  if (override && checkWording(key, channel, override) === null) return override;
  return builtIn;
}

export function render(key: string, channel: Channel, locale: Locale, vars: Record<string, unknown>, opts: { siteOrigin: string; antiPhishingCode?: string | null; override?: TemplateText | null }): Rendered {
  const def = templateDef(key);
  if (!def) throw new RenderError('unknown template');
  const w = pickWording(key, channel, locale, opts.override);
  const value = (name: string) => clean(vars[name]);
  for (const n of def.need) if (!value(n).trim()) throw new RenderError(`missing value ${n}`);
  const fill = (text: string, html: boolean) => text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, n: string) => {
    if (!def.vars.includes(n)) return '';
    const v = value(n);
    if (!html) return v;
    if (def.links?.includes(n)) {
      let ok: boolean;
      try { ok = new URL(v).origin === new URL(opts.siteOrigin).origin; } catch { ok = false; }
      return ok ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(v);
    }
    return esc(v);
  });
  if (channel === 'sms') {
    const text = fill(w.body, false).replace(/\s*\n\s*/g, ' ').trim();
    if (text.length > SMS_MAX + 100) throw new RenderError('SMS too long');
    return { subject: '', text, html: '' };
  }
  const code = opts.antiPhishingCode && /^[A-Za-z0-9-]{4,20}$/.test(opts.antiPhishingCode) ? opts.antiPhishingCode : null;
  const footerText = code ? `\n\n—\nYour anti-phishing code: ${code}` : '';
  const footerBn = code && locale === 'bn' ? `\nআপনার অ্যান্টি-ফিশিং কোড: ${code}` : '';
  const text = `${fill(w.body, false)}${footerText}${footerBn}`;
  const paragraphs = fill(w.body, true).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
  const footerHtml = code ? `<p style="color:#666;font-size:12px">Your anti-phishing code: <b>${esc(code)}</b>${footerBn ? `<br>আপনার অ্যান্টি-ফিশিং কোড: <b>${esc(code)}</b>` : ''}</p>` : '';
  const subject = fill(w.subject ?? '', false).replace(/[\r\n]/g, ' ').slice(0, 200);
  return { subject, text, html: `<!doctype html><html><body style="font-family:Arial,sans-serif;line-height:1.5">${paragraphs}${footerHtml}</body></html>` };
}

export { placeholders };

/**
 * Notifications (platform brief Step 17): the built-in wording of every customer message, and the rules for staff
 * wording that replaces it (stored in notification_templates, changed only with an admin's approval).
 *  - Wording is plain text with {{name}} placeholders. Each template lists the names it may use; any other is refused.
 *  - Staff wording may not contain links, web addresses or HTML: links only ever come from the system's own values
 *    (for example the sign-in link), so a changed template can never send customers to another site.
 *  - Every email ends with the customer's anti-phishing code when they set one (added when sending, not editable).
 */

export const LOCALES = ['en', 'bn'] as const;
export type Locale = (typeof LOCALES)[number];
export type Channel = 'email' | 'sms';

export interface TemplateText { subject?: string; body: string }
export interface TemplateDef {
  /** What it is for, shown to staff. */
  purpose: string;
  /** The placeholders it may use; `need` must appear (the message is useless without them). */
  vars: readonly string[];
  need: readonly string[];
  /** Values that are links made by the system (shown as a link in email). */
  links?: readonly string[];
  email: Record<Locale, Required<TemplateText>>;
  sms?: Record<Locale, { body: string }>;
}

const sms = (en: string, bn: string) => ({ en: { body: en }, bn: { body: bn } });

export const TEMPLATES = {
  verify_email: {
    purpose: 'Confirm the email address after sign-up', vars: ['link'], need: ['link'], links: ['link'],
    email: {
      en: { subject: 'Confirm your email', body: 'Welcome to Helogen.\n\nConfirm your email with this link. It works for 24 hours:\n{{link}}\n\nIf you did not sign up, ignore this email.' },
      bn: { subject: 'আপনার ইমেইল নিশ্চিত করুন', body: 'Helogen-এ স্বাগতম।\n\nএই লিংকে আপনার ইমেইল নিশ্চিত করুন। এটি ২৪ ঘণ্টা কাজ করবে:\n{{link}}\n\nআপনি সাইন আপ না করলে এই ইমেইলটি উপেক্ষা করুন।' },
    },
  },
  reset_password: {
    purpose: 'Password reset link', vars: ['link', 'ip'], need: ['link'], links: ['link'],
    email: {
      en: { subject: 'Reset your password', body: 'Someone asked to reset your password (from {{ip}}).\n\nSet a new password with this link. It works for 30 minutes:\n{{link}}\n\nNot you? Ignore this email. Your password stays the same.' },
      bn: { subject: 'পাসওয়ার্ড রিসেট করুন', body: 'কেউ আপনার পাসওয়ার্ড রিসেট করতে চেয়েছে ({{ip}} থেকে)।\n\nএই লিংকে নতুন পাসওয়ার্ড দিন। এটি ৩০ মিনিট কাজ করবে:\n{{link}}\n\nআপনি না হলে এই ইমেইল উপেক্ষা করুন। পাসওয়ার্ড বদলাবে না।' },
    },
  },
  new_device: {
    purpose: 'Sign-in from a new device', vars: ['ip', 'device'], need: [],
    email: {
      en: { subject: 'New sign-in to your account', body: 'Your account was signed in from a new device.\n\nDevice: {{device}}\nAddress: {{ip}}\n\nNot you? Change your password now and contact support.' },
      bn: { subject: 'আপনার অ্যাকাউন্টে নতুন সাইন-ইন', body: 'নতুন একটি ডিভাইস থেকে আপনার অ্যাকাউন্টে সাইন-ইন হয়েছে।\n\nডিভাইস: {{device}}\nঠিকানা: {{ip}}\n\nআপনি না হলে এখনই পাসওয়ার্ড বদলান এবং সাপোর্টে জানান।' },
    },
  },
  signup_attempt_existing: {
    purpose: 'Someone tried to sign up with an email that already has an account', vars: [], need: [],
    email: {
      en: { subject: 'Someone tried to sign up with your email', body: 'Someone tried to make a new account with this email. You already have one.\n\nForgot your password? Use "Forgot password" on the sign-in page.\nNot you? You can ignore this email.' },
      bn: { subject: 'আপনার ইমেইল দিয়ে কেউ সাইন আপ করতে চেয়েছে', body: 'এই ইমেইল দিয়ে কেউ নতুন অ্যাকাউন্ট খুলতে চেয়েছে। আপনার অ্যাকাউন্ট আগে থেকেই আছে।\n\nপাসওয়ার্ড ভুলে গেলে সাইন-ইন পেজে "Forgot password" ব্যবহার করুন।\nআপনি না হলে এই ইমেইল উপেক্ষা করুন।' },
    },
  },
  recovery_code_used: {
    purpose: 'A recovery code was used to sign in', vars: ['left'], need: [],
    email: {
      en: { subject: 'A recovery code was used', body: 'A recovery code was just used to sign in to your account. You have {{left}} codes left.\n\nNot you? Change your password now and contact support.' },
      bn: { subject: 'একটি রিকভারি কোড ব্যবহার হয়েছে', body: 'আপনার অ্যাকাউন্টে সাইন-ইন করতে একটি রিকভারি কোড ব্যবহার হয়েছে। আর {{left}}টি কোড বাকি।\n\nআপনি না হলে এখনই পাসওয়ার্ড বদলান এবং সাপোর্টে জানান।' },
    },
  },
  security_change: {
    purpose: 'A security setting changed (withdrawals pause for 24 hours)', vars: ['what'], need: ['what'],
    email: {
      en: { subject: 'Your security settings changed', body: 'A security setting on your account changed: {{what}}.\n\nFor your safety, withdrawals are paused for 24 hours.\nNot you? Contact support now.' },
      bn: { subject: 'আপনার নিরাপত্তা সেটিং বদলেছে', body: 'আপনার অ্যাকাউন্টের একটি নিরাপত্তা সেটিং বদলেছে: {{what}}।\n\nনিরাপত্তার জন্য ২৪ ঘণ্টা টাকা তোলা বন্ধ থাকবে।\nআপনি না হলে এখনই সাপোর্টে জানান।' },
    },
  },
  support_pin_changed: {
    purpose: 'The support PIN was set or changed', vars: [], need: [],
    email: {
      en: { subject: 'Your support PIN changed', body: 'Your support PIN was set or changed.\n\nNot you? Contact support now.' },
      bn: { subject: 'আপনার সাপোর্ট পিন বদলেছে', body: 'আপনার সাপোর্ট পিন সেট বা বদল করা হয়েছে।\n\nআপনি না হলে এখনই সাপোর্টে জানান।' },
    },
  },
  support_pin_locked: {
    purpose: 'Too many wrong support PINs', vars: [], need: [],
    email: {
      en: { subject: 'Support PIN locked', body: 'Someone gave a wrong support PIN too many times, so it is locked for now.\n\nNot you? Change your support PIN after signing in.' },
      bn: { subject: 'সাপোর্ট পিন লক হয়েছে', body: 'অনেকবার ভুল সাপোর্ট পিন দেওয়ায় এটি আপাতত লক করা হয়েছে।\n\nআপনি না হলে সাইন-ইন করে সাপোর্ট পিন বদলান।' },
    },
  },
  support_reply: {
    purpose: 'Support answered a ticket', vars: [], need: [],
    email: {
      en: { subject: 'Support answered your ticket', body: 'Our support team answered your ticket. Sign in and open Support to read it.' },
      bn: { subject: 'সাপোর্ট আপনার টিকিটের উত্তর দিয়েছে', body: 'আমাদের সাপোর্ট টিম আপনার টিকিটের উত্তর দিয়েছে। পড়তে সাইন-ইন করে Support খুলুন।' },
    },
  },
  deposit_confirmed: {
    purpose: 'A deposit reached the account', vars: ['amount'], need: ['amount'],
    email: {
      en: { subject: 'Deposit received', body: 'We received your deposit of {{amount}}. It is in your account now.' },
      bn: { subject: 'ডিপোজিট পেয়েছি', body: 'আপনার {{amount}} ডিপোজিট পেয়েছি। এটি এখন আপনার অ্যাকাউন্টে আছে।' },
    },
    sms: sms('Helogen: deposit of {{amount}} received.', 'Helogen: {{amount}} ডিপোজিট পেয়েছি।'),
  },
  withdrawal_completed: {
    purpose: 'A withdrawal was paid out', vars: ['amount', 'received'], need: ['received'],
    email: {
      en: { subject: 'Withdrawal sent', body: 'Your withdrawal of {{amount}} is done. You get {{received}} after fees.\n\nBanks and wallets can take a little time to show it.' },
      bn: { subject: 'টাকা পাঠানো হয়েছে', body: 'আপনার {{amount}} উত্তোলন সম্পন্ন। ফি বাদে আপনি পাবেন {{received}}।\n\nব্যাংক বা ওয়ালেটে দেখাতে একটু সময় লাগতে পারে।' },
    },
    sms: sms('Helogen: withdrawal sent. You get {{received}}.', 'Helogen: টাকা পাঠানো হয়েছে। আপনি পাবেন {{received}}।'),
  },
  withdrawal_rejected: {
    purpose: 'A withdrawal was refused or failed; the money went back', vars: ['amount'], need: ['amount'],
    email: {
      en: { subject: 'Withdrawal not sent', body: 'We could not send your withdrawal of {{amount}}. The money is back in your account.\n\nContact support to learn why.' },
      bn: { subject: 'টাকা পাঠানো যায়নি', body: 'আপনার {{amount}} উত্তোলন পাঠানো যায়নি। টাকা আবার আপনার অ্যাকাউন্টে ফেরত এসেছে।\n\nকারণ জানতে সাপোর্টে যোগাযোগ করুন।' },
    },
    sms: sms('Helogen: withdrawal of {{amount}} not sent. Money is back in your account.', 'Helogen: {{amount}} পাঠানো যায়নি। টাকা অ্যাকাউন্টে ফেরত এসেছে।'),
  },
} satisfies Record<string, TemplateDef>;

export type TemplateKey = keyof typeof TEMPLATES;
export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[];
export const SMS_MAX = 320;
export const BODY_MAX = 3000;
export const SUBJECT_MAX = 150;

export function templateDef(key: string): TemplateDef | null {
  return Object.prototype.hasOwnProperty.call(TEMPLATES, key) ? (TEMPLATES as Record<string, TemplateDef>)[key]! : null;
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;
export const placeholders = (text: string) => [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!);

/**
 * Checks staff wording. Returns a message for staff, or null when it is fine.
 * No links, addresses or HTML; only the template's own placeholders; the needed ones present; length limits.
 */
export function checkWording(key: string, channel: Channel, t: { subject?: string | null; body: string }): string | null {
  const def = templateDef(key);
  if (!def) return 'Choose a message from the list.';
  if (channel === 'sms' && !def.sms) return 'This message is not sent by SMS.';
  const body = t.body.replace(/\r\n/g, '\n');
  if (!body.trim()) return 'Write the message.';
  if (channel === 'email') {
    const subject = (t.subject ?? '').trim();
    if (!subject || subject.length > SUBJECT_MAX || /[\r\n]/.test(subject)) return `Write a one-line subject, up to ${SUBJECT_MAX} characters.`;
  } else if (t.subject) return 'An SMS has no subject.';
  if (body.length > (channel === 'sms' ? SMS_MAX : BODY_MAX)) return channel === 'sms' ? `An SMS can be up to ${SMS_MAX} characters.` : `The message can be up to ${BODY_MAX} characters.`;
  const all = `${t.subject ?? ''}\n${body}`;
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(all)) return 'Remove hidden or control characters.';
  if (/[<>]|https?:|www\.|:\/\/|\b[a-z0-9-]+\.(com|net|org|io|co|bd|info|xyz|me|app|link|ly)\b/i.test(all)) return 'Leave out links, web addresses and HTML. Links come only from the system.';
  const used = placeholders(all);
  const bad = used.filter((v) => !def.vars.includes(v));
  if (bad.length) return `Unknown placeholder: {{${bad[0]}}}. This message can use: ${def.vars.length ? def.vars.map((v) => `{{${v}}}`).join(', ') : 'none'}.`;
  if (/\{\{|\}\}/.test(all.replace(PLACEHOLDER, ''))) return 'Write placeholders as {{name}}.';
  const missing = def.need.filter((v) => !used.includes(v));
  if (missing.length) return `Keep {{${missing[0]}}} in the message.`;
  return null;
}

// Notifications in the background (platform brief Step 17): every 3 seconds sends the email and SMS rows of the
// outbox (sign-in links, security alerts, support replies, deposit and withdrawal messages). Safe to run several at
// once (each row is leased, and marked sent only once; the email provider gets the row's key as idempotency key).
// Email: Resend when MAIL_PROVIDER=resend with MAIL_API_KEY and MAIL_FROM (from the vault). SMS: BulkSMSBD when
// SMS_PROVIDER=bulksmsbd with SMS_API_KEY and SMS_SENDER_ID. Without them, development writes messages to the dev
// mail log; production refuses to start, so customer mail is never silently dropped.
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { IntegrationStore } from '../packages/config/src/integrations.ts';
import { createRequire } from 'node:module';
import { withRetry, FieldCipher, type Query } from '../packages/identity/src/index.ts';
import { FlagRegistry } from '../packages/flags/src/index.ts';
import { BulkSmsBdSender } from '../packages/kyc/src/sms.ts';
import { NotifyWorker, ResendEmail, DevLogEmail, DevLogSms, type EmailSender, type SmsSender } from '../packages/notify/src/index.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
const keys = process.env.FIELD_KEYS;
if (!url || !keys) { console.log('notify worker is off (needs DATABASE_URL and FIELD_KEYS)'); process.exit(0); }
const production = process.env.NODE_ENV === 'production';
const site = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 3 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });
const ring = Object.fromEntries(keys.split(',').map((p) => p.trim().split(':') as [string, string]));
const cipher = new FieldCipher(ring, process.env.FIELD_KEY_ID ?? Object.keys(ring)[0]!);

// Feature flag (CLAUDE.md rule 17): money SMS can be switched off here without touching email.
const flags = new FlagRegistry();
flags.register({ key: 'notifications.sms', description: 'Send deposit and withdrawal SMS to verified phones', defaultOn: true });

const file = production ? undefined : process.env.DEV_MAIL_FILE;
// Keys come from the Admin portal's API integrations page (encrypted, two-person) or the environment, read for every
// message, so a key an admin adds is used within seconds without restarting this worker.
const store = new IntegrationStore({ query: q, cipher, onError: (m) => console.warn(`[integrations] ${m}`) });
const devEmail = production ? null : new DevLogEmail({ production, file });
const devSms = production ? null : new DevLogSms({ production, file });
const sig = (v: Record<string, string>) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
let resend: { sig: string; s: ResendEmail } | null = null;
let bulk: { sig: string; s: BulkSmsBdSender } | null = null;
const email: EmailSender = {
  get id() { return resend ? 'resend' : 'dev-log'; },
  async send(m) {
    const a = await store.get('email');
    if (a.on) {
      if (resend?.sig !== sig(a.values)) resend = { sig: sig(a.values), s: new ResendEmail({ apiKey: a.values.apiKey!, from: a.values.from! }) };
      return resend.s.send(m);
    }
    if (!devEmail) throw new Error('No email sender is set up (API integrations page or MAIL_*).');
    return devEmail.send(m);
  },
};
let sms: SmsSender | null = null;
if (flags.isOn('notifications.sms')) {
  sms = {
    async send(to, text) {
      const a = await store.get('sms');
      if (a.on) {
        if (bulk?.sig !== sig(a.values)) bulk = { sig: sig(a.values), s: new BulkSmsBdSender({ apiKey: a.values.apiKey!, senderId: a.values.senderId! }) };
        return bulk.s.send(to, text);
      }
      if (!devSms) throw new Error('No SMS gateway is set up (API integrations page or SMS_*).');
      return devSms.send(to, text);
    },
  };
}

const worker = new NotifyWorker({
  query: q, email, sms, siteOrigin: site,
  async phoneOf(userId) {
    const r = (await q(`SELECT phone_sealed FROM kyc_profiles WHERE user_id = $1 AND phone_verified_at IS NOT NULL`, [userId]))[0];
    if (!r?.phone_sealed) return null;
    try { return JSON.parse(cipher.decrypt(String(r.phone_sealed), `kyc-phone:${userId}`)) as string; } catch { return null; }
  },
});

console.log(`notify worker running (email and SMS keys from the API integrations page or the environment; sms ${sms ? 'on' : 'off'})`);
for (;;) {
  try {
    const r = await worker.run(20);
    if (r.sent || r.retry || r.failed) console.log(`notifications: ${r.sent} sent, ${r.retry} to try again, ${r.failed} failed`);
  } catch (e) { console.error('notify worker error:', (e as Error).message); }
  await new Promise((res) => setTimeout(res, 3_000));
}

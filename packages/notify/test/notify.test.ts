/**
 * Notifications (Step 17): wording checks, rendering, the database queueing money messages, and the worker
 * (sends once, retries with back-off, gives up, breaker, lease, no phone, staff retry).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { LedgerRepo, MoneyService, DemoPsp, type MoneyActor, type Controls } from '../../money/src/index.ts';
import { testDb, newUser } from '../../money/test/db.ts';
import { checkWording, render, pickWording, NotifyWorker, queueSummary, failedMessages, retryMessage, backoffMinutes, MAX_TRIES, notificationSections, RenderError, DevLogEmail, DevLogSms, ResendEmail, PermanentSendError, type EmailMessage } from '../src/index.ts';

const db = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const key = () => randomBytes(16).toString('hex');
const SITE = 'https://client.helogen.test';

test('staff wording: links, HTML, unknown or missing placeholders and long SMS are refused', () => {
  const ok = { subject: 'Confirm', body: 'Hi. Use {{link}}' };
  assert.equal(checkWording('verify_email', 'email', ok), null);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: 'Go to https://evil.example {{link}}' })!, /links/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: 'Visit evil.com {{link}}' })!, /links/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: '<a href=x>{{link}}</a>' })!, /HTML/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: 'Hello there' })!, /Keep \{\{link\}\}/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: '{{link}} {{password}}' })!, /Unknown placeholder/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: '{{link}} {{ broken' })!, /\{\{name\}\}/);
  assert.match(checkWording('verify_email', 'email', { subject: 'a\nb', body: '{{link}}' })!, /one-line subject/);
  assert.match(checkWording('verify_email', 'email', { ...ok, body: '{{link}}\u202e' })!, /hidden/);
  assert.match(checkWording('verify_email', 'sms', { body: '{{link}}' })!, /not sent by SMS/);
  assert.match(checkWording('deposit_confirmed', 'sms', { body: `{{amount}} ${'x'.repeat(330)}` })!, /320/);
  assert.match(checkWording('deposit_confirmed', 'sms', { subject: 'x', body: '{{amount}}' })!, /no subject/);
  assert.match(checkWording('nope', 'email', ok)!, /Choose/);
  assert.match(checkWording('__proto__', 'email', ok)!, /Choose/);
});

test('render: values are encoded, only own-site links become links, anti-phishing code shown', () => {
  const m = render('new_device', 'email', 'en', { ip: '1.2.3.4', device: '<script>alert(1)</script>' }, { siteOrigin: SITE, antiPhishingCode: 'blue-fox' });
  assert.ok(!m.html.includes('<script>')); assert.ok(m.html.includes('&lt;script&gt;'));
  assert.match(m.text, /anti-phishing code: blue-fox/); assert.match(m.html, /blue-fox/);
  const own = render('verify_email', 'email', 'en', { link: `${SITE}/verify-email?token=abc` }, { siteOrigin: SITE });
  assert.match(own.html, /<a href="https:\/\/client\.helogen\.test\/verify-email\?token=abc">/);
  const other = render('verify_email', 'email', 'en', { link: 'https://evil.example/x' }, { siteOrigin: SITE });
  assert.ok(!other.html.includes('<a '), 'a link to another site is shown as text only');
  assert.throws(() => render('verify_email', 'email', 'en', {}, { siteOrigin: SITE }), RenderError, 'missing needed value');
  assert.equal(render('new_device', 'email', 'en', {}, { siteOrigin: SITE, antiPhishingCode: '<b>bad</b>' }).text.includes('bad'), false, 'odd code ignored');
  const s = render('withdrawal_completed', 'sms', 'bn', { received: '9.50 USD', amount: '10.00 USD' }, { siteOrigin: SITE });
  assert.match(s.text, /9\.50 USD/); assert.equal(s.html, '');
  assert.throws(() => render('verify_email', 'sms', 'en', { link: 'x' }, { siteOrigin: SITE }), RenderError);
  // Staff wording that no longer passes the checks is not used.
  assert.equal(pickWording('verify_email', 'email', 'en', { subject: 'X', body: 'https://evil {{link}}' }).subject, 'Confirm your email');
  assert.equal(pickWording('verify_email', 'email', 'en', { subject: 'X', body: 'Click {{link}}' }).subject, 'X');
  assert.equal(backoffMinutes(1), 1); assert.equal(backoffMinutes(4), 8); assert.equal(backoffMinutes(20), 128);
});

test('senders: dev log refused in production; Resend sends the idempotency key; permanent refusals are told apart', async () => {
  assert.throws(() => new DevLogEmail({ production: true }), /refused in production/);
  assert.throws(() => new DevLogSms({ production: true }), /refused in production/);
  assert.throws(() => new ResendEmail({ apiKey: 'nope', from: 'a@b.co' }), /MAIL_API_KEY/);
  assert.throws(() => new ResendEmail({ apiKey: 're_abcdefghijkl', from: 'not an address' }), /MAIL_FROM/);
  const seen: { url: string; init: RequestInit }[] = [];
  let status = 200;
  const fetchImpl = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response('{}', { status }); }) as unknown as typeof fetch;
  const r = new ResendEmail({ apiKey: 're_abcdefghijkl', from: 'Helogen <no-reply@helogen.test>', fetchImpl });
  const msg = { to: 'a@b.co', subject: 's', text: 't', html: 'h', idempotencyKey: 'hg-k1' };
  await r.send(msg);
  assert.equal(seen[0]!.url, 'https://api.resend.com/emails');
  assert.equal((seen[0]!.init.headers as Record<string, string>)['idempotency-key'], 'hg-k1');
  assert.equal(seen[0]!.init.redirect, 'error');
  status = 422; await assert.rejects(r.send(msg), PermanentSendError);
  status = 429; await assert.rejects(r.send(msg), (e: Error) => !(e instanceof PermanentSendError));
  status = 503; await assert.rejects(r.send(msg), (e: Error) => !(e instanceof PermanentSendError));
});

test('notifications on PostgreSQL: queued by the database, sent once, retried, failed, staff retry', { skip: skip() }, async () => {
  const q = db!.query, raw = db!.raw;
  const ledger = new LedgerRepo(q);
  const psp = new DemoPsp(randomBytes(32).toString('hex'));
  const controls: Controls = { paused: () => false, flag: () => false };
  const money = new MoneyService({ repo: ledger, providers: [psp], controls, approvalLimitMinor: { USD: 100_000n } });
  const actor = async (phone: boolean) => {
    const a: MoneyActor = { user: await newUser(raw), reauthOk: true, withdrawalLockedUntil: null };
    if (phone) await raw(`INSERT INTO kyc_profiles (user_id, phone_sealed, phone_verified_at) VALUES ($1, 'k1:sealed', now())`, [a.user.id]);
    const w = (await money.accounts(a, [])).find((x) => x.kind === 'wallet')!;
    const dep = await money.startDeposit(a, { accountId: w.id, amount: '200', method: 'demo_bank', idempotencyKey: key() });
    assert.ok(dep.ok); if (!dep.ok) throw new Error('deposit');
    const h = psp.finishPayment(dep.deposit.providerRef!, true)!;
    assert.equal(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), 'ok');
    // The same webhook again: still one message.
    assert.match(await money.handleWebhook('demo', h.body, { signature: h.headers['x-demo-signature']!, timestamp: h.headers['x-demo-timestamp']! }), /ok|ignored/);
    return { a, w, dep: dep.deposit };
  };
  const withPhone = await actor(true);
  const noPhone = await actor(false);
  const rows = async (userId: string) => (await raw(`SELECT kind, dedupe_key, payload FROM outbox WHERE user_id = $1 ORDER BY id`, [userId]));
  assert.deepEqual((await rows(withPhone.a.user.id)).map((r) => [r.kind, r.dedupe_key]), [['email', `deposit_confirmed:${withPhone.dep.id}`], ['sms', `sms:deposit_confirmed:${withPhone.dep.id}`]]);
  assert.deepEqual((await rows(noPhone.a.user.id)).map((r) => r.kind), ['email'], 'no SMS without a verified phone');
  assert.equal(((await rows(noPhone.a.user.id))[0]!.payload as Record<string, Record<string, string>>).vars!.amount, '200.00 USD');

  // A withdrawal refused by staff queues "not sent" with the amount.
  const route = (await money.withdrawalRoutes(noPhone.a))[0]!.route;
  const big = await money.requestWithdrawal(noPhone.a, { accountId: noPhone.w.id, amount: '150', route, idempotencyKey: key() });
  assert.ok(big.ok);
  if (big.ok && big.withdrawal.status === 'requested') assert.ok((await money.rejectWithdrawal('x', big.withdrawal.id, 'no')).ok);
  if (big.ok) {
    const st = String((await raw(`SELECT status FROM withdrawals WHERE id = $1`, [big.withdrawal.id]))[0]!.status);
    const want = st === 'completed' ? 'withdrawal_completed' : st === 'rejected' ? 'withdrawal_rejected' : null;
    if (want) assert.equal((await raw(`SELECT count(*)::int AS n FROM outbox WHERE dedupe_key = $1`, [`${want}:${big.withdrawal.id}`]))[0]!.n, 1, st);
  }

  // Database rules.
  await assert.rejects(raw(`INSERT INTO outbox (kind, dedupe_key, user_id, payload) VALUES ('sms', $1, $2, '{"template":"deposit_confirmed","to":"+8801700000000"}')`, [key(), noPhone.a.user.id]), /outbox_sms_shape/);
  await assert.rejects(raw(`INSERT INTO notification_templates (scope, subject, body) VALUES ('verify_email:email:en', 'X', '{{link}}')`, []), /two-person/);

  // The worker, with test senders.
  const sentEmail: EmailMessage[] = [];
  const sentSms: [string, string][] = [];
  let emailDown = false;
  const email = { id: 'test', async send(m: EmailMessage) { if (emailDown) throw new Error('provider down'); sentEmail.push(m); } };
  const sms = { async send(to: string, text: string) { sentSms.push([to, text]); } };
  const phoneOf = async (id: string) => (id === withPhone.a.user.id ? '+8801712345678' : null);
  const worker = new NotifyWorker({ query: q, email, sms, phoneOf, siteOrigin: SITE, breaker: { threshold: 100 } });
  const ours = async () => raw(`SELECT id, kind, sent_at, failed_at, attempts, payload, last_error, next_attempt_at FROM outbox WHERE user_id = ANY($1::uuid[]) ORDER BY id`, [[withPhone.a.user.id, noPhone.a.user.id]]);
  // Two workers at once: every message goes out exactly once.
  const second = new NotifyWorker({ query: q, email, sms, phoneOf, siteOrigin: SITE });
  await Promise.all([worker.run(50), second.run(50), worker.run(50)]);
  const total = (await ours()).length;
  assert.equal(sentEmail.length + sentSms.length, total, 'each row sent once');
  assert.ok((await ours()).every((r) => r.sent_at && !(r.payload as Record<string, unknown>).vars), 'sent, values removed');
  assert.ok(sentEmail.every((m) => m.idempotencyKey.startsWith('hg-') && m.to.endsWith('@example.com')));
  assert.ok(sentSms.some(([to, t]) => to === '+8801712345678' && /200\.00 USD/.test(t)));
  assert.deepEqual(await worker.run(50), { sent: 0, retry: 0, failed: 0 }, 'nothing twice');
  await assert.rejects(raw(`UPDATE outbox SET sent_at = NULL WHERE user_id = $1`, [noPhone.a.user.id]), /stays sent/);
  await assert.rejects(raw(`UPDATE outbox SET dedupe_key = dedupe_key || 'x' WHERE user_id = $1`, [noPhone.a.user.id]), /keeps its kind/);

  // An identity-style email (address in the payload) is sent too, in the customer's language.
  await raw(`INSERT INTO outbox (kind, dedupe_key, payload) VALUES ('email', $1, $2::jsonb)`, [`verify_email:${key()}`, JSON.stringify({ to: 'x@example.com', template: 'verify_email', locale: 'bn', antiPhishingCode: 'Moon-42', vars: { link: `${SITE}/verify-email?token=t` } })]);
  sentEmail.length = 0;
  assert.equal((await worker.run(50)).sent, 1);
  assert.match(sentEmail[0]!.subject, /ইমেইল/); assert.match(sentEmail[0]!.text, /Moon-42/);

  // Provider down: tried again later with back-off, then failed after MAX_TRIES; staff can retry.
  emailDown = true;
  const [row] = await raw(`INSERT INTO outbox (kind, dedupe_key, user_id, payload) VALUES ('email', $1, $2, '{"template":"support_reply","vars":{}}') RETURNING id`, [`support_reply:${key()}`, noPhone.a.user.id]);
  const id = String(row!.id);
  const r1 = await worker.run(50);
  assert.equal(r1.retry, 1);
  const after1 = (await raw(`SELECT attempts, last_error, next_attempt_at > now() + interval '50 seconds' AS later FROM outbox WHERE id = $1`, [id]))[0]!;
  assert.deepEqual([after1.attempts, after1.last_error, after1.later], [1, 'provider down', true]);
  assert.equal((await worker.run(50)).retry, 0, 'not due yet');
  for (let i = 2; i <= MAX_TRIES; i++) {
    await raw(`UPDATE outbox SET next_attempt_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await worker.run(50);
  }
  const f = (await raw(`SELECT attempts, failed_at FROM outbox WHERE id = $1`, [id]))[0]!;
  assert.equal(f.attempts, MAX_TRIES); assert.ok(f.failed_at, 'gave up');
  assert.ok((await failedMessages(q)).some((m) => m.id === id && m.template === 'support_reply' && m.reason === 'provider down'));
  assert.ok((await queueSummary(q)).find((s) => s.kind === 'email')!.failed >= 1);
  emailDown = false;
  assert.equal(await retryMessage(q, id), true);
  assert.equal(await retryMessage(q, id), false, 'only a failed one');
  assert.equal(await retryMessage(q, "1 OR 1=1"), false);
  assert.equal((await worker.run(50)).sent, 1);
  await assert.rejects(raw(`UPDATE outbox SET failed_at = now() WHERE id = $1`, [id]), /stays sent/);

  // SMS to someone with no verified phone, and an unknown template: failed at once (no retries).
  const [s1] = await raw(`INSERT INTO outbox (kind, dedupe_key, user_id, payload) VALUES ('sms', $1, $2, '{"template":"deposit_confirmed","vars":{"amount":"1.00 USD"}}') RETURNING id`, [`sms:x:${key()}`, noPhone.a.user.id]);
  const [s2] = await raw(`INSERT INTO outbox (kind, dedupe_key, user_id, payload) VALUES ('email', $1, $2, '{"template":"made_up","vars":{}}') RETURNING id`, [`x:${key()}`, noPhone.a.user.id]);
  assert.equal((await worker.run(50)).failed, 2);
  const why = await raw(`SELECT id, attempts, last_error FROM outbox WHERE id = ANY($1::bigint[]) ORDER BY id`, [[s1!.id, s2!.id]]);
  assert.deepEqual(why.map((w) => [w.attempts, w.last_error]), [[1, 'no verified phone'], [1, 'unknown template']]);

  // Breaker: a provider that keeps failing pauses the channel; the rows wait untried.
  emailDown = true;
  const paused = new NotifyWorker({ query: q, email, sms, phoneOf, siteOrigin: SITE, breaker: { threshold: 2, pauseMs: 60_000 } });
  for (let i = 0; i < 4; i++) await raw(`INSERT INTO outbox (kind, dedupe_key, user_id, payload) VALUES ('email', $1, $2, '{"template":"support_reply","vars":{}}')`, [`b:${key()}`, noPhone.a.user.id]);
  const b1 = await paused.run(2);
  assert.equal(b1.retry, 2);
  assert.deepEqual(await paused.run(50), { sent: 0, retry: 0, failed: 0 }, 'paused: nothing claimed');
  emailDown = false;

  // The staff settings section checks wording before any request is made.
  const sec = notificationSections(q).notification_templates;
  assert.match(String(await sec.clean({ template: 'verify_email', channel: 'email', locale: 'en', subject: 'Hi', body: 'Go to www.evil.io {{link}}' })), /links/);
  assert.match(String(await sec.clean({ template: 'verify_email', channel: 'email', locale: 'en', reset: '1' })), /Nothing changed/);
  assert.match(String(await sec.clean({ template: 'verify_email', channel: 'sms', locale: 'en', body: '{{link}}' })), /not sent by SMS/);
  assert.match(String(await sec.clean({ template: 'verify_email', channel: 'email', locale: 'fr', subject: 'x', body: '{{link}}' })), /Choose/);
  const good = await sec.clean({ template: 'deposit_confirmed', channel: 'sms', locale: 'en', body: 'Helogen: got {{amount}}. Thanks!' });
  assert.ok(typeof good === 'object' && good);
  assert.deepEqual((good as { rows: unknown[] }).rows, [{ scope: 'deposit_confirmed:sms:en', subject: null, body: 'Helogen: got {{amount}}. Thanks!' }]);
  await assert.rejects(sec.apply((good as { rows: Record<string, unknown>[] }).rows, '00000000-0000-0000-0000-000000000000'), /two-person|foreign key|violates/);
});

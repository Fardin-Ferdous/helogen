/**
 * Support and growth on a real PostgreSQL database: tickets, chat, the support PIN, invite rewards, partners
 * and — the Phase 9 gate — self-referral caught. Tests named "GATE:" are counted by the Phase 9 gate.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCipher, RateLimiter, MemoryStore } from '@helogen/identity';
import { LedgerRepo } from '../../money/src/repo.ts';
import { testDb, newUser, pool, type TestDb } from '../../money/test/db.ts';
import { SupportRepo } from '../src/repo.ts';
import { SupportService, SUPPORT_LIMITS, type StaffActor } from '../src/service.ts';
import { GrowthRepo } from '../src/growth-repo.ts';
import { GrowthService, GROWTH_RULES } from '../src/growth.ts';
import { checkPin, cleanMessage, cleanWebsite, newInviteCode } from '../src/text.ts';
import { searchKb, kbArticle, KB } from '../src/kb.ts';

const db: TestDb | null = await testDb();
after(async () => { await db?.close(); });
const skip = () => !db && 'needs PostgreSQL (set PG_TEST or PG_TEST_URL)';
const raw = (sql: string, p: unknown[] = []) => db!.raw(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await raw(sql, p))[0]!;
const cipher = new FieldCipher({ k1: randomBytes(32).toString('base64') }, 'k1');
const SCRYPT = { N: 2 ** 12, r: 8, p: 1, keyLen: 32 };
const audits: { action: string; target: string }[] = [];
const support = () => new SupportService({ repo: new SupportRepo(db!.query), cipher, limiter: new RateLimiter(new MemoryStore()), scrypt: SCRYPT, audit: async (_s, action, target) => { audits.push({ action, target }); } });
const verified = new Set<string>();
const growth = () => new GrowthService({ repo: new GrowthRepo(db!.query), ledger: new LedgerRepo(db!.query), compliance: { allowance: async (id) => ({ withdraw: verified.has(id) ? 'ok' as const : 'verify' as const }) }, audit: async () => undefined });
const key = () => randomBytes(10).toString('hex');
const hex64 = () => randomBytes(32).toString('hex');

async function user() { return (await newUser(db!.raw)).id; }
async function staff(roles = '{support}'): Promise<StaffActor> {
  const r = await one(`INSERT INTO staff_users (email, name, roles, status) VALUES ($1, 'Test Staff', $2, 'active') RETURNING id`, [`s${key()}@helogen.test`, roles]);
  return { id: String(r.id), name: 'Test Staff', canSupport: true, canPin: true };
}
async function code(userId: string) { return growth().inviteCode(userId); }
/** A sign-up with an invite code, made after the code existed. */
async function invited(codeStr: string, ago = '0 seconds') {
  const r = await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, email_verified_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), now(), $2, now() - $3::interval) RETURNING id`, [`f${key()}@example.com`, codeStr, ago]);
  return String(r.id);
}
async function device(userId: string, h = hex64()) { await raw(`INSERT INTO known_devices (user_id, device_hash) VALUES ($1, $2) RETURNING user_id`, [userId, h]); return h; }
async function login(userId: string, ip: string) { await raw(`INSERT INTO login_events (user_id, result, ip) VALUES ($1, 'success', $2) RETURNING id`, [userId, ip]); }
async function phone(userId: string, h: string) { await raw(`INSERT INTO kyc_profiles (user_id, phone_sealed, phone_hash, phone_verified_at) VALUES ($1, 'k1:x:y:z', $2, now()) RETURNING user_id`, [userId, h]); }
/** A confirmed deposit, paid with `payer` (provider fingerprint hash). */
async function deposit(userId: string, amount: bigint, payer: string | null = hex64(), currency = 'USD') {
  const l = new LedgerRepo(db!.query);
  await l.ensureClearing('demo', currency);
  const w = await l.ensureWallet(userId, currency);
  const d = await l.createDeposit({ userId, accountId: w, amountMinor: amount, currency, provider: 'demo', method: 'demo_card', idempotencyKey: key() });
  assert.ok(typeof d === 'object');
  const ref = `ref_${key()}`;
  assert.ok(await l.depositPending(d.id, ref));
  assert.ok(await l.confirmDeposit(d.id, { amountMinor: amount, currency, providerRef: ref, route: 'Test card', payerHash: payer }));
  return w;
}
async function referral(referredId: string) { return one(`SELECT * FROM referrals WHERE referred_id = $1`, [referredId]); }
async function walletBalance(userId: string, currency = 'USD') {
  const r = (await raw(`SELECT b.balance FROM ledger_accounts a JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = $1`, [`wallet:${userId}:${currency}`]))[0];
  return r ? BigInt(String(r.balance)) : 0n;
}
const rejects = async (sql: string, p: unknown[], re: RegExp) => assert.rejects(raw(sql, p), re);

/* ================= pure checks ================= */
test('support PIN rules, message cleaning, websites, invite codes, help centre search', () => {
  for (const weak of ['111111', '123456', '654321', '121212', '123123', '000000', '696969']) assert.equal(checkPin(weak), 'weak', weak);
  for (const bad of ['12345', '1234567', 'abcdef', '12 456', 123456]) assert.equal(checkPin(bad), 'format', String(bad));
  assert.equal(checkPin('480317'), 'ok');
  assert.equal(cleanMessage('balance < 100 & >50\n\n\n\nthanks'), 'balance < 100 & >50\n\nthanks');
  assert.equal(cleanMessage('pay \u202Eevil\u202C now\u0007'), 'pay evil now');
  assert.equal(cleanMessage('   '), null);
  assert.equal(cleanMessage('x'.repeat(4_001)), null);
  assert.equal(cleanWebsite('fxacademy.example.com/join'), 'fxacademy.example.com/join');
  assert.equal(cleanWebsite('http://user:pw@evil.com'), null);
  assert.equal(cleanWebsite('javascript:alert(1)'), null);
  assert.equal(cleanWebsite('https://evil.com:8443/'), null);
  for (let i = 0; i < 200; i++) assert.match(newInviteCode(randomBytes), /^[A-HJ-KM-NP-Z2-9]{8}$/);
  assert.equal(searchKb('withdraw', 'en')[0]!.slug, 'withdraw-money');
  assert.equal(searchKb('পিন', 'bn')[0]!.slug, 'support-pin');
  assert.equal(searchKb('', 'en').length, KB.length);
  assert.equal(kbArticle('../etc/passwd'), null);
  for (const a of KB) for (const l of ['en', 'bn'] as const) { assert.ok(a.title[l] && a.summary[l] && a.body[l].length > 0, `${a.slug} ${l}`); assert.ok(!/https?:|<|javascript/i.test(a.body[l].join(' ')), 'no links or markup in articles'); }
});

/* ================= tickets and chat ================= */
test('GATE: tickets — own only, encrypted at rest, internal notes hidden, closed stays closed', { skip: skip() }, async () => {
  const svc = support();
  const alice = { userId: await user() }, bob = { userId: await user() };
  const s = await staff();
  const r = await svc.openTicket(alice, { category: 'withdrawal', subject: 'Where is my money?', message: 'I asked for 50 USD <b>yesterday</b>.' });
  assert.ok(r.ok);
  const id = r.ticket.id;
  assert.match(r.ticket.ref, /^HX-\d{6}$/);
  // Stored encrypted: neither the subject nor the message is readable in the database.
  const rowT = await one(`SELECT subject_sealed FROM tickets WHERE id = $1`, [id]);
  const rowM = await one(`SELECT body_sealed FROM ticket_messages WHERE ticket_id = $1`, [id]);
  assert.ok(!String(rowT.subject_sealed).includes('money') && !String(rowM.body_sealed).includes('USD'));
  // Moving a sealed message to another ticket makes it unreadable (the ticket id is bound in).
  const other = await svc.openTicket(alice, { category: 'other', subject: 'Second', message: 'hello there' });
  assert.ok(other.ok);
  await raw(`INSERT INTO ticket_messages (ticket_id, author, body_sealed) VALUES ($1, 'customer', $2) RETURNING id`, [other.ticket.id, rowM.body_sealed]);
  assert.ok((await svc.ticket(alice, other.ticket.id))!.messages.some((m) => m.body === '[unreadable]'));

  assert.equal(await svc.ticket(bob, id), null, 'another customer cannot read it');
  assert.deepEqual(await svc.reply(bob, id, 'hi'), { ok: false, error: 'not_found' });
  assert.deepEqual(await svc.closeTicket(bob, id), { ok: false, error: 'not_found' });
  assert.equal((await svc.myTickets(bob)).length, 0);

  assert.ok((await svc.staffReply(s, id, 'Customer seems worried; checked payout queue.', true)).ok);
  assert.ok((await svc.staffReply(s, id, 'Your withdrawal was paid this morning.', false)).ok);
  const seen = (await svc.ticket(alice, id))!;
  assert.equal(seen.messages.length, 2, 'internal note never shown to the customer');
  assert.ok(!seen.messages.some((m) => m.body.includes('worried')));
  assert.equal(seen.ticket.status, 'waiting_customer');
  assert.equal((await svc.staffTicket(s, id))!.messages.length, 3);
  assert.equal(seen.messages[0]!.body, 'I asked for 50 USD <b>yesterday</b>.', 'kept as text (shown as text, never HTML)');

  assert.ok((await svc.reply(alice, id, 'Thanks!')).ok);
  assert.equal((await svc.ticket(alice, id))!.ticket.status, 'waiting_support');
  assert.ok((await svc.closeTicket(alice, id)).ok);
  assert.deepEqual(await svc.reply(alice, id, 'one more thing'), { ok: false, error: 'closed' });
  assert.deepEqual(await svc.staffReply(s, id, 'late answer', false), { ok: false, error: 'closed' });
  // The database enforces it too.
  await rejects(`INSERT INTO ticket_messages (ticket_id, author, body_sealed) VALUES ($1, 'customer', 'k1:a:b:c') RETURNING id`, [id], /closed ticket/);
  await rejects(`UPDATE tickets SET status = 'waiting_support', closed_at = NULL, closed_by = NULL WHERE id = $1 RETURNING id`, [id], /stays closed/);
  await rejects(`UPDATE ticket_messages SET body_sealed = 'k1:x:y:z' WHERE ticket_id = $1 RETURNING id`, [id], /append-only|not allowed|cannot/i);
  await rejects(`DELETE FROM ticket_messages WHERE ticket_id = $1 RETURNING id`, [id], /append-only|not allowed|cannot/i);
  await rejects(`UPDATE tickets SET user_id = $2 WHERE id = $1 RETURNING id`, [other.ticket.id, bob.userId], /cannot change/);
  await rejects(`INSERT INTO ticket_messages (ticket_id, author, internal, body_sealed) VALUES ($1, 'customer', true, 'k1:a:b:c') RETURNING id`, [other.ticket.id], /check/i);
  assert.ok(audits.some((a) => a.action === 'support.note') && audits.some((a) => a.action === 'support.ticket_viewed'));
});

test('GATE: tickets and chat — limits hold under a burst of clicks', { skip: skip() }, async () => {
  const svc = support();
  const c = { userId: await user() };
  // 10 at once: at most 5 open tickets.
  const r = await Promise.all(Array.from({ length: 10 }, (_, i) => svc.openTicket(c, { category: 'other', subject: `Question ${i}`, message: 'Please help me with this.' })));
  assert.equal(r.filter((x) => x.ok).length, SUPPORT_LIMITS.maxOpenTickets);
  assert.ok(r.filter((x) => !x.ok).every((x) => !x.ok && x.error === 'too_many'));
  // 10 chat messages at once from a customer with no chat: exactly one chat, all messages in it.
  const d = { userId: await user() };
  const sent = await Promise.all(Array.from({ length: 10 }, (_, i) => svc.chatSend(d, `hello ${i}`)));
  assert.ok(sent.every((x) => x.ok), JSON.stringify(sent.filter((x) => !x.ok)));
  assert.equal(Number((await one(`SELECT count(*) AS n FROM tickets WHERE user_id = $1 AND channel = 'chat'`, [d.userId])).n), 1);
  assert.equal((await svc.chat(d))!.messages.length, 10);
  // Polling returns only newer messages.
  const last = (await svc.chat(d))!.messages.at(-1)!.id;
  assert.equal((await svc.chat(d, last))!.messages.length, 0);
  // A script polling the chat far faster than the window does is slowed down.
  const polls = [];
  for (let i = 0; i < 45; i++) polls.push(await svc.chatPoll(d, last));
  assert.ok(polls.slice(0, 40).every((p) => p !== 'limited'));
  assert.ok(polls.slice(40).every((p) => p === 'limited'));
  await rejects(`INSERT INTO tickets (user_id, channel, category, subject_sealed) VALUES ($1, 'chat', 'other', 'k1:a:b:c') RETURNING id`, [d.userId], /tickets_one_open_chat|duplicate/);
  // Bad input.
  assert.deepEqual(await svc.openTicket(d, { category: 'hacking', subject: 'x', message: '' }), { ok: false, error: 'invalid' });
  assert.deepEqual(await svc.reply(d, 'not-a-uuid', 'hi'), { ok: false, error: 'invalid' });
  // Message flood: 30 in 10 minutes per customer.
  const e = { userId: await user() };
  const t = await svc.openTicket(e, { category: 'other', subject: 'Flood', message: 'first' });
  assert.ok(t.ok);
  const flood = [];
  for (let i = 0; i < 35; i++) flood.push(await svc.reply(e, t.ticket.id, `m${i}`));
  assert.ok(flood.some((x) => !x.ok && x.error === 'limited'));
});

/* ================= support PIN ================= */
test('GATE: support PIN — hashed, never shown, 3 tries then locked, even with parallel checks', { skip: skip() }, async () => {
  const svc = support();
  const c = { userId: await user() };
  const s = await staff();
  assert.equal(await svc.verifyPin(s, c.userId, '480317'), 'not_set');
  assert.deepEqual(await svc.setPin(c, '480317', '480317', false), { ok: false, error: 'reauth' });
  assert.deepEqual(await svc.setPin(c, '123456', '123456', true), { ok: false, error: 'weak_pin' });
  assert.deepEqual(await svc.setPin(c, '480317', '480318', true), { ok: false, error: 'pin_mismatch' });
  assert.ok((await svc.setPin(c, '480317', '480317', true)).ok);
  const stored = String((await one(`SELECT pin_hash FROM support_pins WHERE user_id = $1`, [c.userId])).pin_hash);
  assert.match(stored, /^scrypt\$/);
  assert.ok(!stored.includes('480317'));
  assert.ok((await raw(`SELECT 1 FROM outbox WHERE payload->>'template' = 'support_pin_changed' AND payload->>'to' LIKE 'm%'`)).length >= 1, 'customer told by email');

  assert.equal(await svc.verifyPin(s, c.userId, '480317'), 'ok');
  assert.equal(await svc.verifyPin(s, c.userId, '000001'), 'wrong');
  assert.equal(await svc.verifyPin(s, c.userId, '480317'), 'ok', 'a right answer resets the count');
  // 12 wrong guesses at once from several screens: only 3 are ever checked, the rest are refused as locked.
  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => svc.verifyPin(s, c.userId, String(100000 + i * 7919))));
  assert.equal(burst.filter((x) => x === 'wrong').length + burst.filter((x) => x === 'locked').length, 12);
  assert.ok(burst.filter((x) => x === 'wrong').length <= 2, JSON.stringify(burst));
  assert.equal(await svc.verifyPin(s, c.userId, '480317'), 'locked', 'even the right PIN is refused while locked');
  const checks = await raw(`SELECT result FROM support_pin_checks WHERE user_id = $1`, [c.userId]);
  assert.equal(checks.length, 4 + 12 + 1, 'every check is logged');
  assert.ok((await svc.pinStatus(c)).lockedUntil, 'the customer sees the lock');
  // Lock over (an hour later) → works again.
  await raw(`UPDATE support_pins SET locked_until = now() - interval '1 second' WHERE user_id = $1 RETURNING user_id`, [c.userId]);
  assert.equal(await svc.verifyPin(s, c.userId, '480317'), 'ok');
  assert.equal(await svc.verifyPin(s, c.userId, '48031'), 'invalid');
  await rejects(`DELETE FROM support_pin_checks WHERE user_id = $1 RETURNING id`, [c.userId], /append-only|not allowed|cannot/i);
  await assert.rejects(svc.verifyPin({ ...s, canPin: false }, c.userId, '480317'), /denied/);
  // An insider checking many customers: at most 30 checks an hour per staff member (then refused and audited).
  const insider = await staff();
  const many = [];
  for (let i = 0; i < 33; i++) many.push(await svc.verifyPin(insider, await user(), '480317'));
  assert.equal(many.filter((x) => x === 'not_set').length, 30);
  assert.deepEqual(many.slice(30), ['limited', 'limited', 'limited']);
  assert.ok(audits.some((a) => a.action === 'support.pin_check_limited'));
  await assert.rejects(svc.queue({ ...s, canSupport: false }), /denied/);
});

/* ================= invites: self-referral caught ================= */
test('GATE: self-referral caught — same device, same card, same phone; shared network goes to a person', { skip: skip() }, async () => {
  const g = growth();
  const inviter = await user();
  const c = await code(inviter);
  assert.equal(await code(inviter), c, 'one code per customer');
  const dev = await device(inviter);
  const card = hex64();
  await deposit(inviter, 50_00n, card);
  await phone(inviter, 'a'.repeat(64));
  await login(inviter, '203.0.113.7');

  const sameDevice = await invited(c); await device(sameDevice, dev);
  const sameCard = await invited(c); await deposit(sameCard, 150_00n, card);
  const samePhone = await invited(c); await phone(samePhone, 'a'.repeat(64));
  const sameNet = await invited(c); await login(sameNet, '203.0.113.7');
  const honest = await invited(c); await device(honest); await login(honest, '198.51.100.4');
  for (const f of [sameDevice, samePhone, sameNet, honest]) { verified.add(f); await deposit(f, 100_00n); }
  verified.add(sameCard);

  const run = await g.runEngine();
  assert.equal(run.linked, 5);
  assert.equal((await referral(sameDevice)).status, 'blocked'); assert.equal((await referral(sameDevice)).reason, 'same_device');
  assert.equal((await referral(sameCard)).status, 'blocked'); assert.equal((await referral(sameCard)).reason, 'same_payment');
  assert.equal((await referral(samePhone)).status, 'blocked'); assert.equal((await referral(samePhone)).reason, 'same_identity');
  assert.equal((await referral(sameNet)).status, 'review'); assert.equal((await referral(sameNet)).reason, 'same_network');
  const h = await referral(honest);
  assert.equal(h.status, 'held');
  assert.equal(BigInt(String(h.reward_minor)), GROWTH_RULES.rewardMinor);
  const holdMs = new Date(String(h.release_at)).getTime() - new Date(String(h.qualified_at)).getTime();
  assert.ok(Math.abs(holdMs - 30 * 86_400_000) < 5_000, 'held 30 days');

  // Nothing is paid before the 30 days, however often the engine runs; the database refuses it too.
  await g.runEngine(); await g.runEngine();
  assert.equal(await walletBalance(inviter), 50_00n);
  assert.equal(await new LedgerRepo(db!.query).payReferralReward(String(h.id)), null);
  await rejects(`UPDATE referrals SET status = 'paid', paid_at = now() WHERE id = $1 RETURNING id`, [h.id], /30-day hold|check/i);
  await rejects(`UPDATE referrals SET release_at = now() - interval '1 day' WHERE id = $1 RETURNING id`, [h.id], /fixed once held|check/i);

  // The customer sees "not eligible" — never which signal matched.
  const mine = await g.myInvites(inviter);
  assert.equal(mine.friends.length, 5);
  assert.equal(mine.friends.filter((f) => f.status === 'not_eligible').length, 3);
  assert.equal(mine.friends.filter((f) => f.status === 'checking').length, 1);
  assert.ok(!JSON.stringify(mine, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).includes('same_'));
  assert.equal(mine.heldMinor, GROWTH_RULES.rewardMinor);

  // Staff: the shared-network one can be approved; a pair with a strong signal can never be.
  const s = await staff('{compliance}');
  const net = await referral(sameNet);
  await device(sameNet, dev); // later evidence: they also share the device
  await g.runEngine();
  assert.equal(await g.decide(s, String(net.id), true), false, 'cannot approve once a strong signal exists');
  assert.ok(await g.decide(s, String(net.id), false));
  assert.equal((await referral(sameNet)).status, 'blocked');
  // A friend signing up later from a shared office network → staff approves → held.
  const office = await invited(c); await login(office, '203.0.113.7'); verified.add(office); await deposit(office, 100_00n);
  await g.runEngine();
  const off = await referral(office);
  assert.equal(off.status, 'review');
  assert.ok(await g.decide(s, String(off.id), true));
  assert.equal((await referral(office)).status, 'held');

  // A held reward where the same device shows up DURING the 30 days is blocked and never paid.
  await device(honest, dev);
  await raw(`INSERT INTO referral_signals (referral_id, signal) VALUES ($1, 'same_device') ON CONFLICT DO NOTHING RETURNING referral_id`, [h.id]);
  await g.runEngine();
  assert.equal((await referral(honest)).status, 'blocked');
  assert.equal(await walletBalance(inviter), 50_00n);

  // Database rules.
  await rejects(`UPDATE referrals SET referrer_id = $2 WHERE id = $1 RETURNING id`, [off.id, sameCard], /cannot change/);
  await rejects(`INSERT INTO referrals (referred_id, referrer_id, kind, status) VALUES ($1, $1, 'friend', 'waiting') RETURNING id`, [inviter], /check/i);
  await rejects(`DELETE FROM referral_signals WHERE referral_id = $1 RETURNING referral_id`, [h.id], /append-only|not allowed|cannot/i);
  await rejects(`UPDATE referrals SET status = 'held' WHERE id = $1 RETURNING id`, [(await referral(sameDevice)).id], /cannot go/);
});

test('GATE: rewards paid exactly once after 30 days, with 8 engines at once; the ledger balances', { skip: skip() }, async () => {
  const inviter = await user();
  await code(inviter);
  const ids: string[] = [];
  for (let i = 0; i < 24; i++) {
    const f = await user();
    // Already qualified 31 days ago (as if the 30 days have passed).
    const r = await one(`INSERT INTO referrals (referred_id, referrer_id, kind, status, reward_minor, currency, qualified_at, release_at, created_at)
      VALUES ($1, $2, 'friend', 'held', 2000, 'USD', now() - interval '31 days', now() - interval '1 day', now() - interval '40 days') RETURNING id`, [f, inviter]);
    ids.push(String(r.id));
  }
  const runs = await pool(Array.from({ length: 8 }, () => () => growth().runEngine()), 8);
  assert.equal(runs.reduce((n, r) => n + r.paid, 0), 24, 'each reward paid by exactly one engine');
  assert.equal(await walletBalance(inviter), 24n * 2_000n);
  assert.equal(Number((await one(`SELECT count(*) AS n FROM journal_entries WHERE kind = 'referral_reward' AND user_id = $1`, [inviter])).n), 24);
  await growth().runEngine();
  assert.equal(await walletBalance(inviter), 24n * 2_000n, 'running again pays nothing more');
  const rec = await new LedgerRepo(db!.query).reconcile();
  assert.deepEqual(rec.problems, []);
  // Shown in the inviter's history as money in.
  const hist = await new LedgerRepo(db!.query).history(inviter, { type: 'reward' });
  assert.equal(hist.length, 24);
  assert.ok(hist.every((x) => x.amountMinor === 2_000n && x.status === 'referral_reward'));
  // A held reward with a strong signal is never paid by the ledger statement itself.
  const f2 = await user();
  const r2 = await one(`INSERT INTO referrals (referred_id, referrer_id, kind, status, reward_minor, currency, qualified_at, release_at)
    VALUES ($1, $2, 'friend', 'held', 2000, 'USD', now() - interval '31 days', now() - interval '1 day') RETURNING id`, [f2, inviter]);
  await raw(`INSERT INTO referral_signals (referral_id, signal) VALUES ($1, 'same_payment') RETURNING referral_id`, [r2.id]);
  assert.equal(await new LedgerRepo(db!.query).payReferralReward(String(r2.id)), null);
});

test('GATE: invite rules — 21st reward in 30 days goes to review; old users and closed inviters link nobody', { skip: skip() }, async () => {
  const g = growth();
  const inviter = await user();
  const c = await code(inviter);
  for (let i = 0; i < 20; i++) {
    const f = await user();
    await raw(`INSERT INTO referrals (referred_id, referrer_id, kind, status, reward_minor, currency, qualified_at, release_at)
      VALUES ($1, $2, 'friend', 'held', 2000, 'USD', now() - interval '1 day', now() + interval '29 days') RETURNING id`, [f, inviter]);
  }
  const f21 = await invited(c); verified.add(f21); await deposit(f21, 100_00n);
  await g.runEngine();
  const r = await referral(f21);
  assert.equal(r.status, 'review'); assert.equal(r.reason, 'limit');
  // Verification missing or deposit too small → keeps waiting.
  const lazy = await invited(c); await deposit(lazy, 500_00n);
  const small = await invited(c); verified.add(small); await deposit(small, 99_99n);
  await g.runEngine();
  assert.equal((await referral(lazy)).status, 'waiting');
  assert.equal((await referral(small)).status, 'waiting');
  // A code typed by an account created before the code existed links nobody; a locked inviter links nobody.
  const old = await one(`INSERT INTO users (email, country, password_hash, terms_accepted_at, partner_code, created_at) VALUES ($1, 'BD', 'scrypt$x', now(), $2, now() - interval '1 day') RETURNING id`, [`o${key()}@example.com`, c]);
  const locked = await user(); const lc = await code(locked);
  await raw(`UPDATE users SET status = 'locked' WHERE id = $1 RETURNING id`, [locked]);
  const viaLocked = await invited(lc);
  await g.runEngine();
  assert.equal((await raw(`SELECT 1 FROM referrals WHERE referred_id IN ($1, $2)`, [old.id, viaLocked])).length, 0);
});

/* ================= partners ================= */
test('GATE: partners — commission per lot held 30 days, scoped partner area, self-referred clients blocked', { skip: skip() }, async () => {
  const g = growth();
  const ib = await user();
  const s = await staff('{compliance}');
  assert.deepEqual(await g.applyPartner({ userId: ib, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' }), { ok: false, error: 'verify' });
  verified.add(ib);
  assert.deepEqual(await g.applyPartner({ userId: ib, emailVerified: true }, { website: 'javascript:alert(1)', plan: 'I teach a weekly trading class online.' }), { ok: false, error: 'invalid' });
  assert.ok((await g.applyPartner({ userId: ib, emailVerified: true }, { website: 'fxschool.example.com', plan: 'I teach a weekly trading class online.' })).ok);
  await assert.rejects(g.partnerSummary(ib), /not a partner/, 'no partner area before approval');
  assert.equal(await g.decidePartner(s, ib, 'approve', '25'), false, 'rate above 20 USD per lot refused');
  assert.ok(await g.decidePartner(s, ib, 'approve', '5'));
  // The partner's code was made a day ago and the clients signed up 5 hours ago (so their trades can be in the past).
  const c = String((await one(`INSERT INTO referral_codes (code, user_id, created_at) VALUES ($1, $2, now() - interval '1 day') RETURNING code`, ['PTNR' + key().slice(0, 4).toUpperCase(), ib])).code);
  const ibDev = await device(ib);

  const client = await invited(c, '5 hours'); await device(client);
  const fake = await invited(c, '5 hours'); await device(fake, ibDev); // the partner's own second account
  await g.runEngine();
  assert.equal((await referral(client)).kind, 'partner');
  assert.equal((await referral(client)).status, 'active');
  assert.equal((await referral(fake)).status, 'blocked');

  await raw(`INSERT INTO system_flags (key, value) VALUES ('test_trades', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on' RETURNING key`);
  const acct = async (u: string, kind: 'real' | 'demo') => String((await one(`INSERT INTO trading_accounts (user_id, number, kind, type_id, platform, currency, leverage, trading_password_hash, server, demo_balance_minor)
    VALUES ($1, $2, $3, 'pro', 'mt5', 'USD', 500, 'scrypt$1$x', 'Helogen', $4) RETURNING id`, [u, String(20_000_000 + Math.floor(Math.random() * 70_000_000)), kind, kind === 'demo' ? 1_000_000 : null])).id);
  const real = await acct(client, 'real'), demo = await acct(client, 'demo'), fakeReal = await acct(fake, 'real');
  let t = 1;
  const deal = (a: string, vol: number, openedAgo: string, heldSeconds: number, source = 'test_server') => raw(
    `INSERT INTO trade_deals (trading_account_id, ticket, symbol, side, volume_centilots, digits, open_price_points, close_price_points, opened_at, closed_at, profit_minor, currency, source)
     VALUES ($1, $2, 'EURUSD', 'buy', $3, 5, 108000, 108100, now() - $4::interval, now() - $4::interval + make_interval(secs => $5), 100, 'USD', $6) RETURNING id`, [a, t++, vol, openedAgo, heldSeconds, source]);
  await deal(real, 150, '2 hours', 600);           // 1.50 lots → 7.50 USD
  await deal(real, 40, '1 hour', 30);              // held 30 s: churning, no commission
  await deal(real, 100, '10 days', 600);           // opened before the client joined: none
  await deal(demo, 500, '1 hour', 600, 'demo_sim'); // demo account: none
  await deal(fakeReal, 1000, '1 hour', 600);       // blocked client: none
  await deal(real, 20, '1 hour', 600, 'helogen');  // Helogen web terminal deal: 0.20 lots → 1.00 USD
  const run = await g.runEngine();
  assert.equal(run.accrued, 2);
  const sum = await g.partnerSummary(ib);
  assert.equal(sum.heldMinor, 850n);
  assert.equal(sum.lots30d, '1.70');
  assert.equal(sum.clients, 2);
  assert.equal(await walletBalance(ib), 0n, 'held 30 days, not paid yet');
  await rejects(`UPDATE partner_commissions SET status = 'paid', paid_at = now() WHERE partner_id = $1 RETURNING deal_id`, [ib], /30-day hold/);
  await rejects(`UPDATE partner_commissions SET amount_minor = 999999 WHERE partner_id = $1 RETURNING deal_id`, [ib], /cannot change/);

  // The partner area shows no client names, emails or ids.
  const clients = await g.partnerClients(ib);
  const json = JSON.stringify(clients, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  for (const secret of [client, fake, 'example.com', '@']) assert.ok(!json.includes(secret), `partner view leaks ${secret}`);
  assert.ok(clients.every((x) => /^C-[0-9A-F]{8}$/.test(x.client)));
  assert.equal(clients.find((x) => x.status === 'not_eligible')!.commissionMinor, 0n);
  await assert.rejects(g.partnerClients(client), /not a partner/, 'a client cannot open the partner area');

  // 30 days later: commission paid once into the partner wallet, even with 6 engines at once.
  const due = await deal(real, 200, '3 hours', 600);
  await raw(`INSERT INTO partner_commissions (deal_id, partner_id, client_id, volume_centilots, amount_minor, release_at, created_at)
    VALUES ($1, $2, $3, 200, 1000, now() - interval '1 minute', now() - interval '31 days') RETURNING deal_id`, [due[0]!.id, ib, client]);
  const runs = await pool(Array.from({ length: 6 }, () => () => growth().runEngine()), 6);
  assert.equal(runs.reduce((n, r) => n + r.partnersPaid, 0), 1);
  assert.equal(await walletBalance(ib), 1_000n);
  assert.deepEqual((await new LedgerRepo(db!.query).reconcile()).problems, []);
  // Suspended partner: no new commission, nothing paid.
  assert.equal(await g.decidePartner(s, ib, 'suspend'), false, 'a reason is required');
  assert.ok(await g.decidePartner(s, ib, 'suspend', undefined, 'Misleading ads'));
  await deal(real, 300, '30 minutes', 600);
  assert.equal((await g.runEngine()).accrued, 0);
  await assert.rejects(g.partnerSummary(ib), /not a partner/);
  await rejects(`UPDATE partners SET status = 'applied', decided_at = NULL WHERE user_id = $1 RETURNING user_id`, [ib], /cannot go/);
});

/**
 * Verification (KYC) and AML rules.
 *
 * Steps: email → phone (SMS code) → profile (name exactly as on the NID) → NID front + back, checked by a person.
 * Levels: none → basic (accounts may be opened, no money, no trading) → full (NID approved in the Admin CMS:
 * deposits, trading, copy trading, transfers, withdrawals). Proof of residence is optional.
 * 30-day rule: counted from the first deposit; if not fully verified by then, deposits, transfers and trading pause.
 * AML: name screening (sanctions block, PEP review), high-risk countries, large deposits, structuring,
 * rapid in-and-out, the same document or phone on several accounts. Cases go to staff (Phase 6 admin app).
 */
import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FieldCipher, RateLimiter, Limit } from '@helogen/identity';
import { KycRepo, RATES_JSON, isUuid, type Submission } from './repo.ts';
import { inspectFile, type FileProblem } from './files.ts';
import type { Scanner } from './scan.ts';
import { encryptFile, decryptFile, newStorageKey, type BlobStore } from './blobs.ts';
import type { LinkSigner } from './links.ts';
import type { Screener } from './screening.ts';
import type { KycVendor } from './vendor.ts';
import { AML, LIMIT_RATES_MICRO_USD, BASIC_DEPOSIT_CAP_MICRO_USD, BLOCKING_RULES, COUNTRIES, DOC_TYPES, ECONOMIC, LEVELS, NID_NUMBER, PHONE, UPLOAD, VERIFY_WITHIN_DAYS, type DocKind, type Level } from './config.ts';

export interface PhoneSender { send(to: string, text: string): Promise<void> }
export interface KycConfig {
  repo: KycRepo;
  cipher: FieldCipher;
  blobs: BlobStore;
  scanner: Scanner;
  links: LinkSigner;
  screener: Screener;
  vendor: KycVendor;
  sms: PhoneSender;
  /** Name at the start of the SMS (the brand). */
  brand?: () => string;
  /** Secret for keyed fingerprints (phone reuse). Phone numbers are few enough to guess, so a plain hash would leak them. */
  pepper: string;
  limiter?: RateLimiter;
  now?: () => number;
}

export const KYC_MESSAGES = {
  name: 'Enter your name exactly as it is on your NID (letters only).',
  dob: 'Enter a real date of birth. You must be 18 or older.',
  country: 'Choose a country from the list.',
  address: 'Enter your street address.',
  city: 'Enter your city.',
  postal: 'Enter a postal code (letters, numbers, spaces).',
  choice: 'Choose an answer.',
  locked: 'Your details are verified. Contact support to change them.',
  phone: 'Enter your number with country code, like +8801712345678.',
  code: 'Enter the 6-digit code.',
  codeWrong: 'That code is not right.',
  codeExpired: 'That code has expired. Send a new one.',
  codeTooMany: 'Too many tries. Send a new code.',
  tooFast: 'Too many tries. Please wait and try again later.',
  fileEmpty: 'The file is empty.',
  fileTooBig: 'The file is larger than 10 MB.',
  fileType: 'Upload a JPG, PNG or PDF file.',
  fileBroken: 'The file looks damaged. Take a new photo or scan.',
  fileActive: 'This file has scripts, attachments or forms. Upload a plain photo or scan.',
  fileEncrypted: 'Password-protected PDFs cannot be checked. Upload one without a password.',
  fileDimensions: 'The image is too large. Take a normal photo.',
  fileVirus: 'This file did not pass the virus check.',
  fileLimit: 'Too many uploads today. Please try again tomorrow.',
  steps: 'Finish your phone and profile first.',
  docType: 'Choose a document type.',
  sides: 'Upload every side of the document.',
  pending: 'This document is already being checked.',
  done: 'This step is already verified.',
  notFound: 'Not found.',
} as const;

type Fail<C extends string> = { ok: false; code: C; message: string };
const fail = <C extends string>(code: C, message: string): Fail<C> => ({ ok: false, code, message });

const nameRe = /^[\p{L}\p{M}][\p{L}\p{M}' .-]{0,49}$/u;
// Free text is stored, never shown as HTML; still, refuse angle brackets and control characters outright.
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^<>\p{Cc}‪-‮⁦-⁩]+$/u);
export const ProfileInput = z.object({
  firstName: z.string().trim().regex(nameRe),
  lastName: z.string().trim().regex(nameRe),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nationality: z.enum(COUNTRIES),
  residence: z.enum(COUNTRIES),
  address: text(120),
  city: text(60),
  postalCode: z.string().trim().regex(/^[A-Za-z0-9 -]{2,12}$/),
  employment: z.enum(ECONOMIC.employment),
  income: z.enum(ECONOMIC.income),
  netWorth: z.enum(ECONOMIC.netWorth),
  sourceOfFunds: z.enum(ECONOMIC.sourceOfFunds),
  experience: z.enum(ECONOMIC.experience),
  purpose: z.enum(ECONOMIC.purpose),
});
export type Profile = z.infer<typeof ProfileInput>;
const FIELD_MESSAGE: Record<string, string> = {
  firstName: KYC_MESSAGES.name, lastName: KYC_MESSAGES.name, dateOfBirth: KYC_MESSAGES.dob, nationality: KYC_MESSAGES.country, residence: KYC_MESSAGES.country,
  address: KYC_MESSAGES.address, city: KYC_MESSAGES.city, postalCode: KYC_MESSAGES.postal,
};

const FILE_MESSAGES: Record<FileProblem, string> = {
  empty: KYC_MESSAGES.fileEmpty, too_big: KYC_MESSAGES.fileTooBig, type: KYC_MESSAGES.fileType, broken: KYC_MESSAGES.fileBroken,
  active_content: KYC_MESSAGES.fileActive, encrypted: KYC_MESSAGES.fileEncrypted, dimensions: KYC_MESSAGES.fileDimensions,
};

const PHONE_SEND_LIMIT: Limit = { name: 'kyc-phone-send', max: PHONE.sendsPerHour, windowMs: 60 * 60_000 };
const UPLOAD_LIMIT: Limit = { name: 'kyc-upload', max: 30, windowMs: 60 * 60_000 };

export type StepState = 'done' | 'pending' | 'rejected' | 'todo';
export interface KycStatus {
  level: Level;
  steps: { email: StepState; phone: StepState; profile: StepState; identity: StepState; residence: StepState };
  rejectReasons: { identity: string | null; residence: string | null };
  firstDepositAt: Date | null;
  deadline: Date | null;
  expired: boolean;
  underReview: boolean;
  depositedMicroUsd: bigint;
  capMicroUsd: bigint | null;
}

function age(dob: string, now: Date): number | null {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  const born = new Date(Date.UTC(y, m - 1, d));
  if (born.getUTCFullYear() !== y || born.getUTCMonth() !== m - 1 || born.getUTCDate() !== d) return null; // 2001-02-30
  let a = now.getUTCFullYear() - y;
  if (now.getUTCMonth() < m - 1 || (now.getUTCMonth() === m - 1 && now.getUTCDate() < d)) a--;
  return a;
}

export function normalisePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const p = raw.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

/** Name comparison for the NID check: same letters and words; letter case and repeated spaces do not count. */
export function sameName(v: string): string {
  return v.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('en');
}

export class KycService {
  private readonly now: () => number;
  constructor(private readonly cfg: KycConfig) {
    if (cfg.pepper.length < 32) throw new Error('KYC pepper must be at least 32 characters');
    this.now = cfg.now ?? Date.now;
  }

  private seal(userId: string, what: string, value: unknown) { return this.cfg.cipher.encrypt(JSON.stringify(value), `kyc-${what}:${userId}`); }
  private open<T>(userId: string, what: string, sealed: string): T { return JSON.parse(this.cfg.cipher.decrypt(sealed, `kyc-${what}:${userId}`)) as T; }
  private async limited(limit: Limit, subject: string) { return !!this.cfg.limiter && !(await this.cfg.limiter.hit(limit, subject)).allowed; }

  /* ================= Status and limits ================= */

  async status(userId: string): Promise<KycStatus> {
    const [user, p, subs, cases, first, deposited] = await Promise.all([
      this.cfg.repo.user(userId), this.cfg.repo.profile(userId), this.cfg.repo.submissions(userId),
      this.cfg.repo.openCases(userId), this.cfg.repo.firstDepositAt(userId), this.cfg.repo.depositedMicroUsd(userId),
    ]);
    const docStep = (kind: DocKind): [StepState, string | null] => {
      const mine = subs.filter((x) => x.kind === kind);
      if (mine.some((x) => x.status === 'approved')) return ['done', null];
      if (mine.some((x) => x.status === 'pending')) return ['pending', null];
      const last = mine[0];
      return last?.status === 'rejected' ? ['rejected', last.rejectReason] : ['todo', null];
    };
    const [identity, idReason] = docStep('identity');
    const [residence, resReason] = docStep('residence');
    const steps = {
      email: user?.emailVerifiedAt ? 'done' : 'todo',
      phone: p?.phoneVerifiedAt ? 'done' : 'todo',
      profile: p?.profileAt ? 'done' : 'todo',
      identity, residence,
    } as KycStatus['steps'];
    const basic = steps.email === 'done' && steps.phone === 'done' && steps.profile === 'done';
    const level: Level = basic && identity === 'done' ? 'full' : basic ? 'basic' : 'none';
    const deadline = first ? new Date(first.getTime() + VERIFY_WITHIN_DAYS * 86_400_000) : null;
    return {
      level, steps, rejectReasons: { identity: idReason, residence: resReason },
      firstDepositAt: first, deadline, expired: level !== 'full' && !!deadline && this.now() > deadline.getTime(),
      underReview: cases.some((c) => c.severity === 'block'),
      depositedMicroUsd: deposited, capMicroUsd: level === 'full' ? null : BASIC_DEPOSIT_CAP_MICRO_USD,
    };
  }

  /** What money may do for this customer now (plugged into MoneyService as `compliance`). */
  async allowance(userId: string) {
    const st = await this.status(userId);
    const review = st.underReview;
    return {
      deposit: review ? 'review' as const : !LEVELS[st.level].deposit ? 'level' as const : st.expired ? 'expired' as const : 'ok' as const,
      withdraw: review ? 'review' as const : !LEVELS[st.level].withdraw ? 'verify' as const : 'ok' as const,
      transfer: review ? 'review' as const : st.level !== 'full' ? 'verify' as const : st.expired ? 'expired' as const : 'ok' as const,
      depositCap: st.level === 'full' ? null : { capMicroUsd: BASIC_DEPOSIT_CAP_MICRO_USD, ratesJson: RATES_JSON },
      tradingPaused: review || st.expired || st.level !== 'full', // trading needs the NID approved
      level: st.level, // picks the withdrawal limits (Step 12)
    };
  }

  /* ================= Profile ================= */

  async profile(userId: string): Promise<Profile | null> {
    const p = await this.cfg.repo.profile(userId);
    if (!p?.personalSealed || !p.economicSealed) return null;
    return { ...this.open<object>(userId, 'personal', p.personalSealed), ...this.open<object>(userId, 'economic', p.economicSealed) } as Profile;
  }

  async saveProfile(userId: string, raw: unknown) {
    const parsed = ProfileInput.safeParse(raw);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const i of parsed.error.issues) { const k = String(i.path[0]); fields[k] ??= FIELD_MESSAGE[k] ?? KYC_MESSAGES.choice; }
      return { ...fail('invalid', Object.values(fields)[0]!), fields };
    }
    const v = parsed.data;
    const years = age(v.dateOfBirth, new Date(this.now()));
    if (years === null || years < 18 || years > 110) return { ...fail('invalid', KYC_MESSAGES.dob), fields: { dateOfBirth: KYC_MESSAGES.dob } };
    const personal = { firstName: v.firstName, lastName: v.lastName, dateOfBirth: v.dateOfBirth, nationality: v.nationality, residence: v.residence, address: v.address, city: v.city, postalCode: v.postalCode };
    const economic = { employment: v.employment, income: v.income, netWorth: v.netWorth, sourceOfFunds: v.sourceOfFunds, experience: v.experience, purpose: v.purpose };
    const saved = await this.cfg.repo.saveProfile(userId, { personalSealed: this.seal(userId, 'personal', personal), economicSealed: this.seal(userId, 'economic', economic), residence: v.residence, nationality: v.nationality });
    if (!saved) return fail('locked', KYC_MESSAGES.locked);
    await this.cfg.repo.event(userId, 'profile.saved');
    await this.screen(userId, v);
    const risky = [v.residence, v.nationality].filter((c) => AML.highRiskCountries.includes(c));
    if (risky.length) await this.openCase(userId, 'high_risk_country', { countries: risky });
    return { ok: true as const, warning: v.experience === 'none' ? 'experience' as const : null };
  }

  private async screen(userId: string, v: { firstName: string; lastName: string; dateOfBirth: string }) {
    let hits: Awaited<ReturnType<Screener['screen']>>;
    try {
      hits = await this.cfg.screener.screen({ firstName: v.firstName, lastName: v.lastName, birthYear: Number(v.dateOfBirth.slice(0, 4)) });
    } catch {
      // The sanctions list could not be read: never pass silently, a person checks this customer instead.
      await this.openCase(userId, 'screening_unavailable', {});
      return;
    }
    for (const h of hits) {
      await this.cfg.repo.addScreening(userId, h);
      await this.openCase(userId, h.kind === 'sanctions' ? 'sanctions_hit' : 'pep_hit', { list: h.list, entry: h.entryId, score: h.score });
    }
  }

  private async openCase(userId: string, rule: string, details: Record<string, unknown>) {
    const opened = await this.cfg.repo.openCase(userId, rule, BLOCKING_RULES.includes(rule) ? 'block' : 'review', details);
    if (opened) await this.cfg.repo.event(userId, 'aml.case_opened', { rule });
    return opened;
  }

  /* ================= Phone ================= */

  async sendPhoneCode(userId: string, rawPhone: unknown) {
    const phone = normalisePhone(rawPhone);
    if (!phone) return fail('phone', KYC_MESSAGES.phone);
    if (await this.limited(PHONE_SEND_LIMIT, userId)) return fail('rate', KYC_MESSAGES.tooFast);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const phoneHash = createHmac('sha256', this.cfg.pepper).update(`phone:${phone}`).digest('hex');
    await this.cfg.repo.setPhoneCode(userId, this.seal(userId, 'phone', phone), phoneHash, createHash('sha256').update(`${userId}:${code}`).digest('hex'), new Date(this.now() + PHONE.codeMinutes * 60_000));
    await this.cfg.sms.send(phone, `${this.cfg.brand?.() ?? 'Helogen Trader'} code: ${code}. It expires in ${PHONE.codeMinutes} minutes. Never share it.`);
    return { ok: true as const };
  }

  async verifyPhone(userId: string, rawCode: unknown) {
    const code = typeof rawCode === 'string' ? rawCode.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) return fail('code', KYC_MESSAGES.code);
    const r = await this.cfg.repo.checkPhoneCode(userId, createHash('sha256').update(`${userId}:${code}`).digest('hex'), PHONE.maxTries);
    if (r === 'wrong') return fail('code', KYC_MESSAGES.codeWrong);
    if (r === 'expired') return fail('expired', KYC_MESSAGES.codeExpired);
    if (r === 'too_many') return fail('too_many', KYC_MESSAGES.codeTooMany);
    if (r === 'none') return fail('code', KYC_MESSAGES.codeExpired);
    const p = (await this.cfg.repo.profile(userId))!;
    await this.cfg.repo.event(userId, 'phone.verified');
    if (p.phoneHash && (await this.cfg.repo.otherUsersWithPhone(userId, p.phoneHash)) > 0) await this.openCase(userId, 'phone_reuse', {});
    return { ok: true as const };
  }

  async phoneOnFile(userId: string): Promise<string | null> {
    const p = await this.cfg.repo.profile(userId);
    return p?.phoneSealed ? this.open<string>(userId, 'phone', p.phoneSealed) : null;
  }

  /* ================= Documents ================= */

  async upload(userId: string, raw: { side: unknown; bytes: Buffer }) {
    const side = raw.side;
    if (side !== 'front' && side !== 'back' && side !== 'page') return fail('side', KYC_MESSAGES.sides);
    if (raw.bytes.length > UPLOAD.maxBytes) return fail('file', KYC_MESSAGES.fileTooBig); // before any other work
    if (await this.limited(UPLOAD_LIMIT, userId)) return fail('rate', KYC_MESSAGES.tooFast);
    if ((await this.cfg.repo.uploadsSince(userId, new Date(this.now() - 86_400_000))) >= UPLOAD.maxPerDay) return fail('rate', KYC_MESSAGES.fileLimit);
    if ((await this.cfg.repo.looseCount(userId)) >= UPLOAD.maxLoose) return fail('rate', KYC_MESSAGES.fileLimit);
    const kind = inspectFile(raw.bytes);
    if (!kind.ok) {
      await this.cfg.repo.event(userId, 'document.refused', { problem: kind.problem });
      return fail('file', FILE_MESSAGES[kind.problem]);
    }
    const scan = await this.cfg.scanner.scan(raw.bytes);
    if (!scan.clean) {
      await this.cfg.repo.event(userId, 'document.virus', { threat: scan.threat, scanner: this.cfg.scanner.id });
      return fail('virus', KYC_MESSAGES.fileVirus);
    }
    const id = randomUUID();
    const sha = createHash('sha256').update(raw.bytes).digest('hex');
    const { data, key } = encryptFile(raw.bytes, `kyc-doc:${id}`);
    const storageKey = newStorageKey();
    await this.cfg.blobs.put(storageKey, data);
    const doc = await this.cfg.repo.addDocument({ id, userId, side, storageKey, keySealed: this.cfg.cipher.encrypt(key.toString('base64'), `kyc-doc-key:${id}`), sha256: sha, mime: kind.mime, sizeBytes: raw.bytes.length, scanner: this.cfg.scanner.id });
    await this.cfg.repo.event(userId, 'document.uploaded', { side, mime: kind.mime });
    if ((await this.cfg.repo.otherUsersWithFile(userId, sha)) > 0) await this.openCase(userId, 'document_reuse', { document: id });
    return { ok: true as const, document: { id: doc.id, side: doc.side, mime: doc.mime, sizeBytes: doc.sizeBytes } };
  }

  async submit(userId: string, raw: { kind: unknown; docType: unknown; files: unknown }) {
    const kind = raw.kind;
    if (kind !== 'identity' && kind !== 'residence') return fail('doc_type', KYC_MESSAGES.docType);
    const types = DOC_TYPES[kind] as Record<string, readonly string[]>;
    const docType = typeof raw.docType === 'string' && Object.hasOwn(types, raw.docType) ? raw.docType : null;
    if (!docType) return fail('doc_type', KYC_MESSAGES.docType);
    const st = await this.status(userId);
    if (st.steps.phone !== 'done' || st.steps.profile !== 'done') return fail('steps', KYC_MESSAGES.steps);
    if (st.steps[kind] === 'done') return fail('done', KYC_MESSAGES.done);
    if (st.steps[kind] === 'pending') return fail('pending', KYC_MESSAGES.pending);
    const files = Array.isArray(raw.files) ? raw.files as { id?: unknown; side?: unknown }[] : [];
    const need = [...types[docType]!].sort();
    const got = files.map((f) => String(f?.side)).sort();
    const ids = files.map((f) => f?.id);
    if (JSON.stringify(need) !== JSON.stringify(got) || !ids.every(isUuid) || new Set(ids).size !== ids.length) return fail('sides', KYC_MESSAGES.sides);
    const sub = await this.cfg.repo.createSubmission({ userId, kind, docType, vendor: this.cfg.vendor.id, files: files.map((f) => ({ id: String(f.id), side: String(f.side) })) });
    if (sub === 'conflict') return fail('pending', KYC_MESSAGES.pending);
    if (sub === 'files') return fail('sides', KYC_MESSAGES.sides);
    const check = await this.cfg.vendor.createCheck({ submissionId: sub.id, kind, docType, files: files.length });
    await this.cfg.repo.setVendorRef(sub.id, check.ref);
    await this.cfg.repo.event(userId, 'document.submitted', { kind, docType });
    return { ok: true as const, submission: { ...sub, vendorRef: check.ref } as Submission, reviewUrl: check.reviewUrl ?? null };
  }

  /** Vendor webhook: signature + time window + replay store; the decision is read back from the vendor. */
  async handleWebhook(vendorId: string, rawBody: string, headers: { signature: string | null; timestamp: string | null }): Promise<'ok' | 'rejected' | 'ignored'> {
    if (vendorId !== this.cfg.vendor.id) return 'rejected';
    const event = this.cfg.vendor.verifyWebhook(rawBody, headers, this.now());
    if (!event) return 'rejected';
    const source = `kyc:${vendorId}`;
    if (await this.cfg.repo.eventSeen(source, event.eventId)) return 'ignored';
    const sub = await this.cfg.repo.submissionByRef(event.ref);
    const decision = await this.cfg.vendor.getDecision(event.ref);
    if (sub && decision && decision.status !== 'pending') {
      const ok = await this.cfg.repo.decide(sub.id, decision.status, decision.status === 'rejected' ? decision.reason.slice(0, 300) : null);
      if (ok) await this.cfg.repo.event(sub.userId, `document.${decision.status}`, { kind: sub.kind });
    }
    await this.cfg.repo.recordEvent(source, event.eventId);
    return sub ? 'ok' : 'ignored';
  }

  async documents(userId: string) {
    return (await this.cfg.repo.documents(userId)).map((x) => ({ id: x.id, side: x.side, mime: x.mime, sizeBytes: x.sizeBytes, submissionId: x.submissionId, createdAt: x.createdAt }));
  }
  submissions(userId: string) { return this.cfg.repo.submissions(userId); }

  /** A 5-minute link to view one of the customer's own documents. */
  async fileLink(userId: string, docId: unknown): Promise<string | null> {
    if (!isUuid(docId)) return null;
    const doc = await this.cfg.repo.document(userId, docId);
    return doc ? this.cfg.links.sign(doc.id, userId, this.now()) : null;
  }

  /** Opens a signed link for the signed-in customer. Wrong user, bad or old link → null (the route shows 404). */
  async openFile(sessionUserId: string, token: unknown): Promise<{ bytes: Buffer; mime: string; ext: string } | null> {
    const t = this.cfg.links.verify(String(token ?? ''), this.now());
    if (!t || t.userId !== sessionUserId) return null;
    const doc = await this.cfg.repo.document(sessionUserId, t.docId);
    if (!doc) return null;
    const stored = await this.cfg.blobs.get(doc.storageKey);
    if (!stored) return null;
    const key = Buffer.from(this.cfg.cipher.decrypt(doc.keySealed, `kyc-doc-key:${doc.id}`), 'base64');
    const bytes = decryptFile(stored, key, `kyc-doc:${doc.id}`);
    return { bytes, mime: doc.mime, ext: doc.mime === 'application/pdf' ? 'pdf' : doc.mime === 'image/png' ? 'png' : 'jpg' };
  }

  /* ================= AML rules on money ================= */

  /** After money arrives: large single deposit; several deposits just under the line (structuring). */
  async afterDeposit(userId: string): Promise<void> {
    const recent = await this.cfg.repo.recentDeposits(userId, AML.structuringWindowHours);
    const large = recent.filter((x) => x.microUsd >= AML.largeDepositMicroUsd);
    if (large.length) await this.openCase(userId, 'large_deposit', { deposits: large.map((x) => x.id).slice(0, 10) });
    const small = recent.filter((x) => x.microUsd < AML.largeDepositMicroUsd);
    const total = small.reduce((a, x) => a + x.microUsd, 0n);
    if (small.length >= AML.structuringCount && total >= AML.structuringTotalMicroUsd) {
      await this.openCase(userId, 'structuring', { count: small.length, totalUsd: (total / 1_000_000n).toString() });
    }
  }

  /** Before a withdrawal: most of what just came in going straight back out → staff check it. */
  async withdrawalRisk(userId: string, amountMinor: bigint, currency: string): Promise<{ extraReview: boolean }> {
    const rate = LIMIT_RATES_MICRO_USD[currency] ?? 1_000_000n;
    const thisOne = amountMinor * rate;
    const cameIn = (await this.cfg.repo.recentDeposits(userId, AML.rapidWindowHours)).reduce((a, x) => a + x.microUsd, 0n);
    if (cameIn === 0n) return { extraReview: false };
    const goingOut = (await this.cfg.repo.recentWithdrawalsMicroUsd(userId, AML.rapidWindowHours)) + thisOne;
    const share = Number((goingOut * 1000n) / cameIn) / 1000;
    if (goingOut >= AML.rapidMinMicroUsd && share >= AML.rapidShare) {
      await this.openCase(userId, 'rapid_withdrawal', { shareOfRecentDeposits: Math.round(share * 100) });
      return { extraReview: true };
    }
    return { extraReview: false };
  }

  openCases(userId: string) { return this.cfg.repo.openCases(userId); }

  /* ================= Back office (Phase 6; the admin app checks the staff role and writes the audit) ================= */

  allOpenCases() { return this.cfg.repo.allOpenCases(); }
  async closeCase(staffId: string, caseId: unknown, note: unknown): Promise<{ ok: true; userId: string } | { ok: false }> {
    const n = typeof note === 'string' ? note.trim() : '';
    if (typeof caseId !== 'string' || n.length < 5 || n.length > 1000) return { ok: false };
    const c = await this.cfg.repo.caseById(caseId);
    if (!c || c.status !== 'open' || !(await this.cfg.repo.closeCase(c.id, staffId, n))) return { ok: false };
    await this.cfg.repo.event(c.userId, 'aml.case_closed', { rule: c.rule });
    return { ok: true, userId: c.userId };
  }
  /** A compliance officer opens any customer's document (the admin app logs who looked at what). */
  async openDocumentForStaff(docId: unknown): Promise<{ bytes: Buffer; mime: string; ext: string; userId: string } | null> {
    if (!isUuid(docId)) return null;
    const doc = await this.cfg.repo.documentById(docId);
    if (!doc) return null;
    const stored = await this.cfg.blobs.get(doc.storageKey);
    if (!stored) return null;
    const key = Buffer.from(this.cfg.cipher.decrypt(doc.keySealed, `kyc-doc-key:${doc.id}`), 'base64');
    return { bytes: decryptFile(stored, key, `kyc-doc:${doc.id}`), mime: doc.mime, ext: doc.mime === 'application/pdf' ? 'pdf' : doc.mime === 'image/png' ? 'png' : 'jpg', userId: doc.userId };
  }

  /* ================= Admin CMS: manual NID review ================= */

  /** Waiting NID checks, oldest first (compliance). */
  pendingIdentityChecks() { return this.cfg.repo.pendingManual(); }
  recentIdentityDecisions() { return this.cfg.repo.recentManual(); }

  /** Everything a reviewer needs for one check: the profile name and date of birth, and the NID photos. */
  async identityCheck(submissionId: unknown) {
    if (typeof submissionId !== 'string') return null;
    const sub = await this.cfg.repo.submissionById(submissionId);
    if (!sub || sub.kind !== 'identity') return null;
    const p = await this.profile(sub.userId);
    const docs = await this.cfg.repo.documentsOfSubmission(sub.id);
    return { submission: sub, profileName: p ? `${p.firstName} ${p.lastName}` : null, dateOfBirth: p?.dateOfBirth ?? null, nationality: p?.nationality ?? null,
      documents: docs.map((d) => ({ id: d.id, side: d.side, mime: d.mime })) };
  }

  /**
   * A compliance officer decides a NID check. To approve, they type the name and number exactly as printed on the
   * card: the name must match the profile name exactly (same letters and words; case and extra spaces ignored),
   * and the same NID number can never be approved for a second customer.
   */
  async decideIdentity(staffId: string, submissionId: unknown, input: { approve: boolean; nameOnCard?: unknown; nidNumber?: unknown; reason?: unknown }):
    Promise<{ ok: true; userId: string } | { ok: false; code: 'not_found' | 'name_mismatch' | 'nid_format' | 'nid_used' | 'reason' | 'no_profile' }> {
    const c = await this.identityCheck(submissionId);
    if (!c || c.submission.status !== 'pending' || c.submission.vendor !== 'manual') return { ok: false, code: 'not_found' };
    const sub = c.submission;
    if (!input.approve) {
      const reason = typeof input.reason === 'string' ? input.reason.trim().replace(/\s+/g, ' ') : '';
      if (reason.length < 5 || reason.length > 300 || /[<>]/.test(reason)) return { ok: false, code: 'reason' };
      if ((await this.cfg.repo.decideManual({ subId: sub.id, staffId, approve: false, reason, numberHash: null, nameSealed: null })) !== 'ok') return { ok: false, code: 'not_found' };
      await this.cfg.repo.event(sub.userId, 'document.rejected', { kind: sub.kind, by: 'staff' });
      return { ok: true, userId: sub.userId };
    }
    if (!c.profileName) return { ok: false, code: 'no_profile' };
    const onCard = typeof input.nameOnCard === 'string' ? input.nameOnCard : '';
    if (!onCard.trim() || sameName(onCard) !== sameName(c.profileName)) return { ok: false, code: 'name_mismatch' };
    const number = typeof input.nidNumber === 'string' ? input.nidNumber.replace(/[\s-]/g, '') : '';
    if (!NID_NUMBER.test(number)) return { ok: false, code: 'nid_format' };
    const numberHash = createHmac('sha256', this.cfg.pepper).update(`nid:${number}`).digest('hex');
    const r = await this.cfg.repo.decideManual({ subId: sub.id, staffId, approve: true, reason: null, numberHash, nameSealed: this.seal(sub.userId, 'nid-name', onCard.trim()) });
    if (r === 'nid_used') {
      await this.openCase(sub.userId, 'document_reuse', { nid: 'already approved for another customer' });
      return { ok: false, code: 'nid_used' };
    }
    if (r !== 'ok') return { ok: false, code: 'not_found' };
    await this.cfg.repo.event(sub.userId, 'document.approved', { kind: sub.kind, by: 'staff' });
    return { ok: true, userId: sub.userId };
  }

  /** True when a vendor check reference belongs to this customer (test review page). */
  async ownsCheck(userId: string, ref: unknown): Promise<boolean> {
    if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{4,100}$/.test(ref)) return false;
    return (await this.cfg.repo.submissionByRef(ref))?.userId === userId;
  }
}

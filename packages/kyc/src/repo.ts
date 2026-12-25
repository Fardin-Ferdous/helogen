/**
 * Database access for verification and AML. Owner (user_id) is in every customer query.
 * Every change that must not race (phone code tries, one pending check per kind, one open case per rule)
 * is one SQL statement. AML reads the money tables (deposits, withdrawals) read-only.
 */
import type { Query } from '@helogen/identity';
import { LIMIT_RATES_MICRO_USD } from './config.ts';

type Row = Record<string, unknown>;
const d = (v: unknown) => (v == null ? null : new Date(String(v)));
const s = (v: unknown) => (v == null ? null : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);

/** Rates as JSON text for SQL: unknown currencies count at a very high rate (never under-counted). */
export const RATES_JSON = JSON.stringify(Object.fromEntries(Object.entries(LIMIT_RATES_MICRO_USD).map(([k, v]) => [k, v.toString()])));
export const UNKNOWN_RATE = '1000000';
export const microUsdSql = (amount: string, currency: string, ratesParam: string) =>
  `(${amount} * coalesce((${ratesParam}::jsonb ->> ${currency})::bigint, ${UNKNOWN_RATE}))`;

export interface ProfileRow {
  personalSealed: string | null; economicSealed: string | null; residence: string | null; nationality: string | null;
  profileAt: Date | null; phoneSealed: string | null; phoneHash: string | null; phoneVerifiedAt: Date | null; phoneCodeExpires: Date | null; phoneCodeTries: number;
}
export interface Submission { id: string; userId: string; kind: 'identity' | 'residence'; docType: string; status: 'pending' | 'approved' | 'rejected'; vendor: string; vendorRef: string | null; rejectReason: string | null; createdAt: Date; decidedAt: Date | null }
export interface DocumentRow { id: string; userId: string; submissionId: string | null; side: string; storageKey: string; keySealed: string; sha256: string; mime: string; sizeBytes: number; createdAt: Date }
export interface AmlCase { id: string; userId: string; rule: string; severity: 'review' | 'block'; status: 'open' | 'closed'; details: Record<string, unknown>; openedAt: Date }

const SUB_COLS = 'id, user_id, kind, doc_type, status, vendor, vendor_ref, reject_reason, created_at, decided_at';
const toSub = (r: Row): Submission => ({ id: String(r.id), userId: String(r.user_id), kind: r.kind as Submission['kind'], docType: String(r.doc_type), status: r.status as Submission['status'], vendor: String(r.vendor), vendorRef: s(r.vendor_ref), rejectReason: s(r.reject_reason), createdAt: d(r.created_at)!, decidedAt: d(r.decided_at) });
const DOC_COLS = 'id, user_id, submission_id, side, storage_key, key_sealed, sha256, mime, size_bytes, created_at';
const toDoc = (r: Row): DocumentRow => ({ id: String(r.id), userId: String(r.user_id), submissionId: s(r.submission_id), side: String(r.side), storageKey: String(r.storage_key), keySealed: String(r.key_sealed), sha256: String(r.sha256), mime: String(r.mime), sizeBytes: Number(r.size_bytes), createdAt: d(r.created_at)! });
const toCase = (r: Row): AmlCase => ({ id: String(r.id), userId: String(r.user_id), rule: String(r.rule), severity: r.severity as AmlCase['severity'], status: r.status as AmlCase['status'], details: (typeof r.details === 'string' ? JSON.parse(r.details) : r.details) as Record<string, unknown>, openedAt: d(r.opened_at)! });

export class KycRepo {
  constructor(private readonly q: Query) {}

  async user(userId: string): Promise<{ emailVerifiedAt: Date | null; country: string } | null> {
    const r = (await this.q(`SELECT email_verified_at, country FROM users WHERE id = $1`, [userId]))[0];
    return r ? { emailVerifiedAt: d(r.email_verified_at), country: String(r.country) } : null;
  }

  async profile(userId: string): Promise<ProfileRow | null> {
    const r = (await this.q(`SELECT * FROM kyc_profiles WHERE user_id = $1`, [userId]))[0];
    if (!r) return null;
    return { personalSealed: s(r.personal_sealed), economicSealed: s(r.economic_sealed), residence: s(r.residence_country), nationality: s(r.nationality), profileAt: d(r.profile_at),
      phoneSealed: s(r.phone_sealed), phoneHash: s(r.phone_hash), phoneVerifiedAt: d(r.phone_verified_at), phoneCodeExpires: d(r.phone_code_expires), phoneCodeTries: Number(r.phone_code_tries) };
  }

  /** Saves the profile unless identity is already approved (then details are locked; staff change them). */
  async saveProfile(userId: string, p: { personalSealed: string; economicSealed: string; residence: string; nationality: string }): Promise<boolean> {
    const rows = await this.q(
      `INSERT INTO kyc_profiles (user_id, personal_sealed, economic_sealed, residence_country, nationality, profile_at)
       SELECT $1, $2, $3, $4, $5, now()
       WHERE NOT EXISTS (SELECT 1 FROM kyc_submissions WHERE user_id = $1 AND kind = 'identity' AND status = 'approved')
       ON CONFLICT (user_id) DO UPDATE SET personal_sealed = EXCLUDED.personal_sealed, economic_sealed = EXCLUDED.economic_sealed,
         residence_country = EXCLUDED.residence_country, nationality = EXCLUDED.nationality, profile_at = now(), updated_at = now()
       RETURNING user_id`, [userId, p.personalSealed, p.economicSealed, p.residence, p.nationality]);
    return rows.length === 1;
  }

  /** New phone code: a different number un-verifies the old one. */
  async setPhoneCode(userId: string, phoneSealed: string, phoneHash: string, codeHash: string, expires: Date): Promise<void> {
    await this.q(
      `INSERT INTO kyc_profiles (user_id, phone_sealed, phone_hash, phone_code_hash, phone_code_expires, phone_code_tries)
       VALUES ($1, $2, $3, $4, $5, 0)
       ON CONFLICT (user_id) DO UPDATE SET phone_sealed = EXCLUDED.phone_sealed, phone_hash = EXCLUDED.phone_hash,
         phone_verified_at = CASE WHEN kyc_profiles.phone_hash = EXCLUDED.phone_hash THEN kyc_profiles.phone_verified_at ELSE NULL END,
         phone_code_hash = EXCLUDED.phone_code_hash, phone_code_expires = EXCLUDED.phone_code_expires, phone_code_tries = 0, updated_at = now()
       RETURNING user_id`, [userId, phoneSealed, phoneHash, codeHash, expires.toISOString()]);
  }

  /** One statement: counts the try, and only a right, fresh code within the try limit verifies (once). */
  async checkPhoneCode(userId: string, codeHash: string, maxTries: number): Promise<'ok' | 'wrong' | 'expired' | 'too_many' | 'none'> {
    const r = (await this.q(
      `UPDATE kyc_profiles SET phone_code_tries = phone_code_tries + 1, updated_at = now(),
         phone_verified_at = CASE WHEN phone_code_hash = $2 AND phone_code_expires > now() THEN now() ELSE phone_verified_at END,
         phone_code_hash   = CASE WHEN phone_code_hash = $2 AND phone_code_expires > now() THEN NULL ELSE phone_code_hash END
       WHERE user_id = $1 AND phone_code_hash IS NOT NULL AND phone_code_tries < $3
       RETURNING phone_code_hash IS NULL AS ok, phone_code_expires > now() AS fresh`, [userId, codeHash, maxTries]))[0];
    if (r) return r.ok === true || r.ok === 't' ? 'ok' : r.fresh === true || r.fresh === 't' ? 'wrong' : 'expired';
    const p = await this.profile(userId);
    if (!p || !p.phoneSealed) return 'none';
    return p.phoneCodeTries >= maxTries && p.phoneCodeExpires ? 'too_many' : 'none';
  }

  async otherUsersWithPhone(userId: string, phoneHash: string): Promise<number> {
    return Number((await this.q(`SELECT count(*) AS n FROM kyc_profiles WHERE phone_hash = $2 AND user_id <> $1 AND phone_verified_at IS NOT NULL`, [userId, phoneHash]))[0]!.n);
  }

  async uploadsSince(userId: string, since: Date): Promise<number> {
    return Number((await this.q(`SELECT count(*) AS n FROM kyc_documents WHERE user_id = $1 AND created_at > $2`, [userId, since.toISOString()]))[0]!.n);
  }
  async looseCount(userId: string): Promise<number> {
    return Number((await this.q(`SELECT count(*) AS n FROM kyc_documents WHERE user_id = $1 AND submission_id IS NULL`, [userId]))[0]!.n);
  }

  async addDocument(doc: { id: string; userId: string; side: string; storageKey: string; keySealed: string; sha256: string; mime: string; sizeBytes: number; scanner: string }): Promise<DocumentRow> {
    return toDoc((await this.q(
      `INSERT INTO kyc_documents (id, user_id, side, storage_key, key_sealed, sha256, mime, size_bytes, scanner)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${DOC_COLS}`,
      [doc.id, doc.userId, doc.side, doc.storageKey, doc.keySealed, doc.sha256, doc.mime, doc.sizeBytes, doc.scanner]))[0]!);
  }

  async document(userId: string, docId: string): Promise<DocumentRow | null> {
    if (!isUuid(docId)) return null;
    const r = (await this.q(`SELECT ${DOC_COLS} FROM kyc_documents WHERE id = $1 AND user_id = $2`, [docId, userId]))[0];
    return r ? toDoc(r) : null;
  }
  async documents(userId: string): Promise<DocumentRow[]> {
    return (await this.q(`SELECT ${DOC_COLS} FROM kyc_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [userId])).map(toDoc);
  }

  /** Other customers who uploaded exactly the same file. */
  async otherUsersWithFile(userId: string, sha: string): Promise<number> {
    return Number((await this.q(`SELECT count(DISTINCT user_id) AS n FROM kyc_documents WHERE sha256 = $2 AND user_id <> $1`, [userId, sha]))[0]!.n);
  }

  /**
   * One statement: creates the submission only if every listed file is this customer's, loose and has the
   * expected side, then attaches them. The partial unique index allows one pending check per kind.
   */
  async createSubmission(p: { userId: string; kind: string; docType: string; vendor: string; files: { id: string; side: string }[] }): Promise<Submission | 'conflict' | 'files'> {
    if (!p.files.every((f) => isUuid(f.id))) return 'files';
    const ids = p.files.map((f) => f.id).join(',');
    const pairs = p.files.map((f) => `${f.id}:${f.side}`).join(',');
    const rows = await this.q(
      `WITH want AS (SELECT split_part(x, ':', 1)::uuid AS id, split_part(x, ':', 2) AS side FROM unnest(string_to_array($6, ',')) AS x),
       ok AS (SELECT count(*) AS n FROM kyc_documents k JOIN want w ON w.id = k.id AND w.side = k.side WHERE k.user_id = $1 AND k.submission_id IS NULL),
       s AS (INSERT INTO kyc_submissions (user_id, kind, doc_type, vendor)
             SELECT $1, $2, $3, $4 FROM ok WHERE ok.n = $7
             ON CONFLICT (user_id, kind) WHERE status = 'pending' DO NOTHING RETURNING ${SUB_COLS}),
       a AS (UPDATE kyc_documents SET submission_id = s.id FROM s WHERE kyc_documents.id = ANY(string_to_array($5, ',')::uuid[]) AND kyc_documents.user_id = $1 RETURNING kyc_documents.id)
       SELECT s.*, (SELECT count(*) FROM a) AS attached, (SELECT n FROM ok) AS matched FROM s
       UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, (SELECT n FROM ok) WHERE NOT EXISTS (SELECT 1 FROM s)`,
      [p.userId, p.kind, p.docType, p.vendor, ids, pairs, p.files.length]);
    const r = rows[0]!;
    if (r.id == null) return Number(r.matched) === p.files.length ? 'conflict' : 'files';
    return toSub(r);
  }

  async setVendorRef(subId: string, ref: string): Promise<void> {
    await this.q(`UPDATE kyc_submissions SET vendor_ref = $2 WHERE id = $1 AND vendor_ref IS NULL RETURNING id`, [subId, ref]);
  }
  async submissionByRef(ref: string): Promise<Submission | null> {
    const r = (await this.q(`SELECT ${SUB_COLS} FROM kyc_submissions WHERE vendor_ref = $1`, [ref]))[0];
    return r ? toSub(r) : null;
  }
  async submissions(userId: string): Promise<Submission[]> {
    return (await this.q(`SELECT ${SUB_COLS} FROM kyc_submissions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [userId])).map(toSub);
  }
  /* ---------------- Admin CMS: manual NID review (Step 2) ---------------- */
  async pendingManual(limit = 200): Promise<Submission[]> {
    return (await this.q(`SELECT ${SUB_COLS} FROM kyc_submissions WHERE vendor = 'manual' AND status = 'pending' ORDER BY created_at LIMIT $1`, [limit])).map(toSub);
  }
  async recentManual(limit = 50): Promise<(Submission & { decidedBy: string | null })[]> {
    return (await this.q(`SELECT ${SUB_COLS}, decided_by FROM kyc_submissions WHERE vendor = 'manual' AND status <> 'pending' ORDER BY decided_at DESC LIMIT $1`, [limit]))
      .map((r) => ({ ...toSub(r), decidedBy: s(r.decided_by) }));
  }
  async submissionById(id: string): Promise<Submission | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT ${SUB_COLS} FROM kyc_submissions WHERE id = $1`, [id]))[0];
    return r ? toSub(r) : null;
  }
  async documentsOfSubmission(subId: string): Promise<DocumentRow[]> {
    return (await this.q(`SELECT ${DOC_COLS} FROM kyc_documents WHERE submission_id = $1 ORDER BY side`, [subId])).map(toDoc);
  }
  /**
   * A person's decision on a pending manual check, once. Approval stores the NID number as a keyed hash and the
   * name on the card sealed. 'nid_used' = this NID is already approved for another customer (database rule).
   */
  async decideManual(p: { subId: string; staffId: string; approve: boolean; reason: string | null; numberHash: string | null; nameSealed: string | null }): Promise<'ok' | 'not_pending' | 'nid_used'> {
    try {
      const rows = await this.q(
        `UPDATE kyc_submissions SET status = $3, reject_reason = $4, decided_at = now(), decided_by = $2, doc_number_hash = $5, name_on_doc_sealed = $6
         WHERE id = $1 AND status = 'pending' AND vendor = 'manual' RETURNING id`,
        [p.subId, p.staffId, p.approve ? 'approved' : 'rejected', p.reason, p.numberHash, p.nameSealed]);
      return rows.length === 1 ? 'ok' : 'not_pending';
    } catch (e) {
      if (/kyc_submissions_one_nid|duplicate key/.test(String((e as Error).message))) return 'nid_used';
      throw e;
    }
  }

  /** Only a pending submission can be decided, once. */
  async decide(subId: string, status: 'approved' | 'rejected', reason: string | null): Promise<boolean> {
    return (await this.q(`UPDATE kyc_submissions SET status = $2, reject_reason = $3, decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`, [subId, status, reason])).length === 1;
  }

  async eventSeen(source: string, eventId: string): Promise<boolean> {
    return (await this.q(`SELECT 1 AS x FROM webhook_events WHERE provider = $1 AND event_id = $2`, [source, eventId])).length === 1;
  }
  async recordEvent(source: string, eventId: string): Promise<void> {
    await this.q(`INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`, [source, eventId]);
  }

  async addScreening(userId: string, h: { list: string; kind: string; entryId: string; score: number }): Promise<void> {
    await this.q(`INSERT INTO screening_results (user_id, list_name, list_kind, entry_id, score) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`, [userId, h.list, h.kind, h.entryId, h.score]);
  }

  /** Opens a case unless one is already open for this customer and rule. True when a new case was opened. */
  async openCase(userId: string, rule: string, severity: 'review' | 'block', details: Record<string, unknown>): Promise<boolean> {
    return (await this.q(
      `INSERT INTO aml_cases (user_id, rule, severity, details) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (user_id, rule) WHERE status = 'open' DO NOTHING RETURNING id`, [userId, rule, severity, JSON.stringify(details)])).length === 1;
  }
  async openCases(userId: string): Promise<AmlCase[]> {
    return (await this.q(`SELECT * FROM aml_cases WHERE user_id = $1 AND status = 'open' ORDER BY opened_at`, [userId])).map(toCase);
  }
  async allOpenCases(limit = 200): Promise<AmlCase[]> {
    return (await this.q(`SELECT * FROM aml_cases WHERE status = 'open' ORDER BY severity = 'block' DESC, opened_at LIMIT $1`, [limit])).map(toCase);
  }
  async caseById(id: string): Promise<AmlCase | null> {
    if (!isUuid(id)) return null;
    const r = (await this.q(`SELECT * FROM aml_cases WHERE id = $1`, [id]))[0];
    return r ? toCase(r) : null;
  }
  async documentById(docId: string): Promise<DocumentRow | null> {
    if (!isUuid(docId)) return null;
    const r = (await this.q(`SELECT ${DOC_COLS} FROM kyc_documents WHERE id = $1`, [docId]))[0];
    return r ? toDoc(r) : null;
  }
  async closeCase(caseId: string, staffId: string, note: string): Promise<boolean> {
    return (await this.q(`UPDATE aml_cases SET status = 'closed', closed_at = now(), closed_by = $2, close_note = $3 WHERE id = $1 AND status = 'open' RETURNING id`, [caseId, staffId, note])).length === 1;
  }

  async event(userId: string, kind: string, details: Record<string, unknown> = {}): Promise<void> {
    await this.q(`INSERT INTO kyc_events (user_id, kind, details) VALUES ($1, $2, $3::jsonb) RETURNING id`, [userId, kind, JSON.stringify(details)]);
  }

  /* ----- read-only facts from the money tables ----- */

  async firstDepositAt(userId: string): Promise<Date | null> {
    return d((await this.q(`SELECT min(coalesce(confirmed_at, created_at)) AS t FROM deposits WHERE user_id = $1 AND status = 'confirmed'`, [userId]))[0]!.t);
  }
  async depositedMicroUsd(userId: string): Promise<bigint> {
    const r = (await this.q(`SELECT coalesce(sum(${microUsdSql('amount_minor', 'currency', '$2')}), 0) AS t FROM deposits WHERE user_id = $1 AND status NOT IN ('failed', 'cancelled')`, [userId, RATES_JSON]))[0]!;
    return BigInt(String(r.t).split('.')[0]!);
  }
  async recentDeposits(userId: string, hours: number): Promise<{ id: string; microUsd: bigint; at: Date }[]> {
    return (await this.q(
      `SELECT id, ${microUsdSql('amount_minor', 'currency', '$3')} AS m, confirmed_at FROM deposits
       WHERE user_id = $1 AND status = 'confirmed' AND confirmed_at > now() - make_interval(hours => $2) ORDER BY confirmed_at`, [userId, hours, RATES_JSON]))
      .map((r) => ({ id: String(r.id), microUsd: BigInt(String(r.m).split('.')[0]!), at: d(r.confirmed_at)! }));
  }
  async recentWithdrawalsMicroUsd(userId: string, hours: number): Promise<bigint> {
    const r = (await this.q(
      `SELECT coalesce(sum(${microUsdSql('amount_minor', 'currency', '$3')}), 0) AS t FROM withdrawals
       WHERE user_id = $1 AND status NOT IN ('rejected', 'cancelled') AND created_at > now() - make_interval(hours => $2)`, [userId, hours, RATES_JSON]))[0]!;
    return BigInt(String(r.t).split('.')[0]!);
  }
}

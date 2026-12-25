/**
 * Production readiness records in the database (migration 0050): check results, documents, two-admin sign-offs and
 * external pen-test findings. Nothing here ever holds a key or a document's content (documents are encrypted files
 * on disk; rows hold only their fingerprint).
 */
import { readinessCategory, type ReadinessCategory } from './readiness.ts';
import type { IntegrationQuery, IntegrationStore } from './integrations.ts';

export type ReadinessEventKind = 'check' | 'verified' | 'withdrawn' | 'document' | 'finding';
export interface ReadinessEvent { id: string; category: string; kind: ReadinessEventKind; ok: boolean | null; detail: string; data: Record<string, unknown>; staffId: string | null; requestId: string | null; at: Date }
export interface ReadinessDocument { id: string; category: string; docKind: string; title: string; reference: string | null; mime: string; sizeBytes: number; sha256: string; expiresOn: string | null; uploadedBy: string; at: Date; withdrawnAt: Date | null; storageKey: string; keySealed: string }
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type FindingStatus = 'open' | 'fixed' | 'retest_passed' | 'retest_failed' | 'accepted';
export interface PentestFinding { id: string; ref: string; title: string; severity: FindingSeverity; component: string; status: FindingStatus; note: string | null; createdAt: Date; updatedAt: Date }

export const FINDING_SEVERITIES: readonly FindingSeverity[] = ['critical', 'high', 'medium', 'low', 'info'];
/** Allowed finding changes (the database checks the same): only a passed retest closes a finding. */
export const FINDING_NEXT: Record<FindingStatus, readonly FindingStatus[]> = {
  open: ['fixed', 'accepted'],
  fixed: ['retest_passed', 'retest_failed'],
  retest_failed: ['fixed'],
  retest_passed: [],
  accepted: [],
};

const SAFE = /^[^\u0000-\u001f\u007f<>]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dateText = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class ReadinessRepo {
  constructor(private readonly q: IntegrationQuery) {}

  async events(category: string | null, limit = 50): Promise<ReadinessEvent[]> {
    const rows = category
      ? await this.q(`SELECT * FROM readiness_events WHERE category = $1 ORDER BY created_at DESC LIMIT $2`, [category, limit])
      : await this.q(`SELECT * FROM readiness_events ORDER BY created_at DESC LIMIT $1`, [limit]);
    return rows.map(toEvent);
  }
  /** Per section: the latest check, and the latest sign-off or withdrawal. */
  async latest(): Promise<Map<string, { check: ReadinessEvent | null; signOff: ReadinessEvent | null; lastDoc: Date | null }>> {
    const rows = await this.q(
      `SELECT DISTINCT ON (category, grp) *, CASE WHEN kind = 'check' THEN 'check' WHEN kind IN ('verified', 'withdrawn') THEN 'sign' ELSE 'doc' END AS grp
         FROM readiness_events WHERE kind IN ('check', 'verified', 'withdrawn', 'document')
        ORDER BY category, grp, created_at DESC`, []);
    const out = new Map<string, { check: ReadinessEvent | null; signOff: ReadinessEvent | null; lastDoc: Date | null }>();
    for (const r of rows) {
      const e = toEvent(r);
      const cur = out.get(e.category) ?? { check: null, signOff: null, lastDoc: null };
      if (r.grp === 'check') cur.check = e; else if (r.grp === 'sign') cur.signOff = e; else cur.lastDoc = e.at;
      out.set(e.category, cur);
    }
    return out;
  }
  async addCheck(category: string, ok: boolean, detail: string, data: Record<string, unknown>, staffId: string | null): Promise<void> {
    await this.q(`INSERT INTO readiness_events (category, kind, ok, detail, data, staff_id) VALUES ($1, 'check', $2, $3, $4::jsonb, $5)`,
      [category, ok, detail.slice(0, 600) || 'Checked.', JSON.stringify(data).length <= 8000 ? JSON.stringify(data) : '{}', staffId]);
  }

  async documents(category: string | null, withWithdrawn = false): Promise<ReadinessDocument[]> {
    const rows = await this.q(
      `SELECT * FROM readiness_documents WHERE ($1::text IS NULL OR category = $1) AND ($2 OR withdrawn_at IS NULL) ORDER BY created_at DESC LIMIT 200`,
      [category, withWithdrawn]);
    return rows.map(toDocument);
  }
  async document(id: string): Promise<ReadinessDocument | null> {
    if (!UUID.test(id)) return null;
    const r = (await this.q(`SELECT * FROM readiness_documents WHERE id = $1`, [id]))[0];
    return r ? toDocument(r) : null;
  }
  async addDocument(d: { category: string; docKind: string; title: string; reference: string | null; storageKey: string; keySealed: string; mime: string; sizeBytes: number; sha256: string; expiresOn: string | null; staffId: string }): Promise<string> {
    const r = await this.q(
      `INSERT INTO readiness_documents (category, doc_kind, title, reference, storage_key, key_sealed, mime, size_bytes, sha256, expires_on, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11) RETURNING id`,
      [d.category, d.docKind, d.title, d.reference, d.storageKey, d.keySealed, d.mime, d.sizeBytes, d.sha256, d.expiresOn, d.staffId]);
    const id = String(r[0]!.id);
    await this.q(`INSERT INTO readiness_events (category, kind, ok, detail, data, staff_id) VALUES ($1, 'document', true, $2, $3::jsonb, $4)`,
      [d.category, `Uploaded: ${d.title}`.slice(0, 600), JSON.stringify({ document: id, kind: d.docKind, sha256: d.sha256, expiresOn: d.expiresOn }), d.staffId]);
    return id;
  }
  async withdrawDocument(id: string, staffId: string): Promise<boolean> {
    const doc = await this.document(id);
    if (!doc || doc.withdrawnAt) return false;
    const r = await this.q(`UPDATE readiness_documents SET withdrawn_at = now(), withdrawn_by = $2 WHERE id = $1 AND withdrawn_at IS NULL RETURNING id`, [id, staffId]);
    if (!r.length) return false;
    await this.q(`INSERT INTO readiness_events (category, kind, ok, detail, data, staff_id) VALUES ($1, 'document', false, $2, $3::jsonb, $4)`,
      [doc.category, `Withdrawn: ${doc.title}`.slice(0, 600), JSON.stringify({ document: id, kind: doc.docKind }), staffId]);
    return true;
  }

  async findings(): Promise<PentestFinding[]> {
    return (await this.q(`SELECT * FROM pentest_findings ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, created_at`, [])).map(toFinding);
  }
  /** Adds a finding from the external report. Returns what to fix, or null when saved. */
  async addFinding(f: { ref: string; title: string; severity: string; component: string; note: string }, staffId: string): Promise<string | null> {
    const ref = f.ref.trim(); const title = f.title.trim(); const component = f.component.trim(); const note = f.note.trim();
    if (!/^[A-Za-z0-9._-]{1,30}$/.test(ref)) return 'Reference: letters, numbers, dot, dash or underscore (up to 30).';
    if (title.length < 3 || title.length > 200 || !SAFE.test(title)) return 'Title: 3 to 200 characters, no angle brackets.';
    if (!(FINDING_SEVERITIES as readonly string[]).includes(f.severity)) return 'Pick a severity.';
    if (component.length < 2 || component.length > 120 || !SAFE.test(component)) return 'Component: 2 to 120 characters.';
    if (note.length > 2000 || !/^[^\u0000-\u0009\u000b-\u001f\u007f<>]*$/.test(note)) return 'Note: up to 2000 characters, no angle brackets.';
    if ((await this.q(`SELECT 1 AS x FROM pentest_findings WHERE ref = $1`, [ref])).length) return 'A finding with this reference exists.';
    const r = await this.q(`INSERT INTO pentest_findings (ref, title, severity, component, note, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
      [ref, title, f.severity, component, note || null, staffId]);
    await this.q(`INSERT INTO readiness_events (category, kind, ok, detail, data, staff_id) VALUES ('pentest', 'finding', $1, $2, $3::jsonb, $4)`,
      [f.severity === 'info' || f.severity === 'low', `Finding ${ref} added (${f.severity}): ${title}`.slice(0, 600), JSON.stringify({ finding: String(r[0]!.id), ref, severity: f.severity, status: 'open' }), staffId]);
    return null;
  }
  async setFindingStatus(id: string, status: string, note: string, staffId: string): Promise<string | null> {
    if (!UUID.test(id)) return 'Finding not found.';
    const cur = (await this.q(`SELECT * FROM pentest_findings WHERE id = $1`, [id]))[0];
    if (!cur) return 'Finding not found.';
    const f = toFinding(cur);
    if (!(FINDING_NEXT[f.status] as readonly string[]).includes(status)) return `A finding that is ${f.status.replace('_', ' ')} cannot become ${status.replace('_', ' ')}.`;
    const n = note.trim();
    if (n.length > 2000 || !/^[^\u0000-\u0009\u000b-\u001f\u007f<>]*$/.test(n)) return 'Note: up to 2000 characters, no angle brackets.';
    if (status === 'accepted' && n.length < 10) return 'Accepting a risk needs a reason (at least 10 characters).';
    const r = await this.q(`UPDATE pentest_findings SET status = $2, note = COALESCE(NULLIF($3, ''), note), updated_by = $4 WHERE id = $1 AND status = $5 RETURNING id`, [id, status, n, staffId, f.status]);
    if (!r.length) return 'Someone changed this finding. Reload the page.';
    await this.q(`INSERT INTO readiness_events (category, kind, ok, detail, data, staff_id) VALUES ('pentest', 'finding', $1, $2, $3::jsonb, $4)`,
      [status === 'retest_passed', `Finding ${f.ref}: ${f.status} → ${status}`.slice(0, 600), JSON.stringify({ finding: id, ref: f.ref, from: f.status, to: status }), staffId]);
    return null;
  }
}

function toEvent(r: Record<string, unknown>): ReadinessEvent {
  return { id: String(r.id), category: String(r.category), kind: r.kind as ReadinessEventKind, ok: r.ok === null || r.ok === undefined ? null : Boolean(r.ok), detail: String(r.detail),
    data: obj(r.data), staffId: r.staff_id ? String(r.staff_id) : null, requestId: r.request_id ? String(r.request_id) : null, at: new Date(String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at)) };
}
function toDocument(r: Record<string, unknown>): ReadinessDocument {
  return { id: String(r.id), category: String(r.category), docKind: String(r.doc_kind), title: String(r.title), reference: r.reference ? String(r.reference) : null, mime: String(r.mime),
    sizeBytes: Number(r.size_bytes), sha256: String(r.sha256), expiresOn: dateText(r.expires_on), uploadedBy: String(r.uploaded_by), at: new Date(String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at)),
    withdrawnAt: r.withdrawn_at ? new Date(String(r.withdrawn_at instanceof Date ? r.withdrawn_at.toISOString() : r.withdrawn_at)) : null, storageKey: String(r.storage_key), keySealed: String(r.key_sealed) };
}
function toFinding(r: Record<string, unknown>): PentestFinding {
  const d = (v: unknown) => new Date(String(v instanceof Date ? v.toISOString() : v));
  return { id: String(r.id), ref: String(r.ref), title: String(r.title), severity: r.severity as FindingSeverity, component: String(r.component), status: r.status as FindingStatus, note: r.note ? String(r.note) : null, createdAt: d(r.created_at), updatedAt: d(r.updated_at) };
}

/** Needed values of a section that are saved (or come from the server settings) / needed in total. */
export function neededValues(c: ReadinessCategory, store: IntegrationStore): { have: number; needed: number; missing: string[] } {
  let have = 0; let needed = 0; const missing: string[] = [];
  for (const s of c.slots) {
    const v = store.view(s.id);
    for (const k of s.need) {
      needed++;
      const f = v?.fields.find((x) => x.key === k);
      if (f && f.source !== 'none') have++; else missing.push(`${v ? '' : s.id + ': '}${f?.label ?? k}`);
    }
  }
  return { have, needed, missing };
}

/**
 * The admin sign-off handlers (StaffService ReadinessOps). A sign-off says "an admin checked the outside proof",
 * so it is refused while needed details or required documents are missing. The request carries only the section, the
 * action and the admin's note of what was checked.
 */
export function readinessOps(cfg: { query: IntegrationQuery; store: IntegrationStore }) {
  const repo = new ReadinessRepo(cfg.query);
  return {
    async clean(raw: Record<string, unknown>): Promise<Record<string, unknown> | string | null> {
      const c = readinessCategory(String(raw.category ?? ''));
      if (!c || c.verification === 'none') return null;
      const action = String(raw.action ?? '');
      if (action !== 'verify' && action !== 'withdraw') return null;
      const evidence = typeof raw.evidence === 'string' ? raw.evidence.trim() : '';
      if (evidence.length < 5 || evidence.length > 300 || !SAFE.test(evidence)) return 'Write what you checked and where (5 to 300 characters, no angle brackets).';
      if (action === 'verify') {
        await cfg.store.refresh();
        const v = neededValues(c, cfg.store);
        if (v.have < v.needed) return `Save the missing details first: ${v.missing.slice(0, 3).join(', ')}.`;
        const docs = await repo.documents(c.id);
        const today = new Date().toISOString().slice(0, 10);
        for (const d of c.documents.filter((x) => x.required)) {
          const doc = docs.find((x) => x.docKind === d.kind);
          if (!doc) return `Upload the ${d.label.toLowerCase()} first.`;
          if (doc.expiresOn && doc.expiresOn < today) return `The ${d.label.toLowerCase()} has expired. Upload the renewed one.`;
        }
      }
      return { action, category: c.id, name: c.title, evidence };
    },
    async apply(p: Record<string, unknown>, requestId: string): Promise<Record<string, unknown>> {
      const c = readinessCategory(String(p.category ?? ''));
      if (!c) throw new Error('unknown readiness section');
      const verify = p.action === 'verify';
      await cfg.query(
        `INSERT INTO readiness_events (category, kind, ok, detail, request_id) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (request_id) WHERE request_id IS NOT NULL DO NOTHING`,
        [c.id, verify ? 'verified' : 'withdrawn', verify, `${verify ? 'An admin confirmed the proof' : 'An admin withdrew the sign-off'}: ${String(p.evidence ?? '')}`.slice(0, 600), requestId]);
      if (!(await cfg.query(`SELECT 1 AS x FROM readiness_events WHERE request_id = $1`, [requestId])).length) throw new Error('the sign-off was not recorded');
      return { readiness: c.id, action: String(p.action) };
    },
  };
}

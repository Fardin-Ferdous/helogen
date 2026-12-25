/**
 * Legal documents (owner's final brief, 2026-12-12): Terms, Privacy, Risk disclosure, Client agreement and the rest,
 * with versions and an approval chain. The TEXTS come from the company's lawyer: nothing here writes legal wording.
 *
 * State machine (rule 12; the database trigger in migration 0050 checks the same):
 *   draft → in_review → approved → published → superseded (a newer version was published)
 *   in_review → draft (sent back with a note) · draft / approved / published → withdrawn
 * Rules: only the author edits a draft; an admin approves it; an admin publishes it. One version per document
 * and language is published at a time. A published text never changes: a change is a new version.
 */
import type { Query } from './service.ts';

export const LEGAL_DOCS = [
  { slug: 'client-agreement', title: 'Client agreement', at: ['signup', 'trading'] },
  { slug: 'terms', title: 'Terms of use', at: ['signup'] },
  { slug: 'privacy', title: 'Privacy policy', at: ['signup'] },
  { slug: 'risk', title: 'Risk disclosure', at: ['signup', 'trading'] },
  { slug: 'cookies', title: 'Cookie policy', at: ['signup'] },
  { slug: 'trading-conditions', title: 'Trading conditions', at: ['trading'] },
  { slug: 'payments', title: 'Deposit and withdrawal policy', at: ['payments'] },
  { slug: 'aml', title: 'AML and KYC policy', at: ['payments'] },
  { slug: 'disclosures', title: 'Regulatory disclosures', at: ['signup'] },
] as const;
export type LegalSlug = (typeof LEGAL_DOCS)[number]['slug'];
export type LegalLocale = 'en' | 'bn';
export type LegalStatus = 'draft' | 'in_review' | 'approved' | 'published' | 'superseded' | 'withdrawn';
export const LEGAL_NEXT: Record<LegalStatus, readonly LegalStatus[]> = {
  draft: ['in_review', 'withdrawn'],
  in_review: ['draft', 'approved'],
  approved: ['published', 'withdrawn'],
  published: ['superseded', 'withdrawn'],
  superseded: [],
  withdrawn: [],
};
export const LEGAL_MESSAGES = {
  doc: 'Pick a document.',
  locale: 'Choose English or Bangla.',
  title: 'Title: 3 to 120 characters.',
  body: 'Text: 1 to 100,000 characters, no hidden characters.',
  jurisdiction: 'Jurisdiction: 2 to 120 characters.',
  date: 'Effective date: write it as YYYY-MM-DD.',
  note: 'Note: up to 500 characters.',
  open: 'This document already has a version in progress. Finish or withdraw it first.',
  notFound: 'This version was not found.',
  author: 'Only the person who wrote this draft can change or send it.',
  own: 'Only an admin can approve or send back a legal text.',
  state: 'This version is not at that step any more. Reload the page.',
  returnNote: 'Say what to change (5 to 500 characters).',
  reason: 'Write a reason (5 to 500 characters).',
} as const;

export interface LegalVersion {
  id: string; slug: LegalSlug; locale: LegalLocale; version: number; title: string; body: string; jurisdiction: string; effectiveOn: string;
  changeNote: string | null; status: LegalStatus; createdBy: string; createdAt: Date; updatedAt: Date; submittedAt: Date | null;
  reviewedBy: string | null; reviewedAt: Date | null; reviewNote: string | null; publishedBy: string | null; publishedAt: Date | null; endedAt: Date | null;
}
export interface PublishedLegal { slug: LegalSlug; locale: LegalLocale; version: number; title: string; body: string; jurisdiction: string; effectiveOn: string; publishedAt: Date }
type Result = { ok: true; id: string } | { ok: false; message: string };

const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
const LINE_HIDDEN = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isLegalSlug = (s: unknown): s is LegalSlug => LEGAL_DOCS.some((d) => d.slug === s);
const okDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const fail = (message: string): Result => ({ ok: false, message });

/** Checks the editable parts of a draft. Returns the clean values or what to fix. */
export function cleanLegalInput(raw: { title?: unknown; body?: unknown; jurisdiction?: unknown; effectiveOn?: unknown; changeNote?: unknown }):
  { title: string; body: string; jurisdiction: string; effectiveOn: string; changeNote: string | null } | string {
  const title = String(raw.title ?? '').trim();
  const body = String(raw.body ?? '').replace(/\r\n?/g, '\n').trim();
  const jurisdiction = String(raw.jurisdiction ?? '').trim();
  const effectiveOn = String(raw.effectiveOn ?? '').trim();
  const changeNote = String(raw.changeNote ?? '').trim();
  if (title.length < 3 || title.length > 120 || LINE_HIDDEN.test(title)) return LEGAL_MESSAGES.title;
  if (!body || body.length > 100_000 || HIDDEN.test(body)) return LEGAL_MESSAGES.body;
  if (jurisdiction.length < 2 || jurisdiction.length > 120 || LINE_HIDDEN.test(jurisdiction)) return LEGAL_MESSAGES.jurisdiction;
  if (!okDate(effectiveOn)) return LEGAL_MESSAGES.date;
  if (changeNote.length > 500 || LINE_HIDDEN.test(changeNote)) return LEGAL_MESSAGES.note;
  return { title, body, jurisdiction, effectiveOn, changeNote: changeNote || null };
}

/** A legal text as blocks for the page: "# " and "## " lines are headings, "- " lines are list items. Shown as text. */
export function legalBlocks(body: string): ({ kind: 'h2' | 'h3' | 'p'; text: string } | { kind: 'ul'; items: string[] })[] {
  const out: ({ kind: 'h2' | 'h3' | 'p'; text: string } | { kind: 'ul'; items: string[] })[] = [];
  for (const chunk of body.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = chunk.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    if (lines.every((l) => /^\s*[-•]\s+/.test(l))) { out.push({ kind: 'ul', items: lines.map((l) => l.replace(/^\s*[-•]\s+/, '')) }); continue; }
    if (lines.length === 1 && /^##\s+/.test(lines[0]!)) { out.push({ kind: 'h3', text: lines[0]!.replace(/^##\s+/, '') }); continue; }
    if (lines.length === 1 && /^#\s+/.test(lines[0]!)) { out.push({ kind: 'h2', text: lines[0]!.replace(/^#\s+/, '') }); continue; }
    out.push({ kind: 'p', text: lines.join('\n') });
  }
  return out;
}

const dateOf = (v: unknown) => (v ? new Date(v instanceof Date ? v.getTime() : String(v)) : null);
function toVersion(r: Record<string, unknown>): LegalVersion {
  return {
    id: String(r.id), slug: String(r.slug) as LegalSlug, locale: String(r.locale) as LegalLocale, version: Number(r.version), title: String(r.title), body: String(r.body),
    jurisdiction: String(r.jurisdiction), effectiveOn: r.effective_on instanceof Date ? r.effective_on.toISOString().slice(0, 10) : String(r.effective_on).slice(0, 10),
    changeNote: r.change_note ? String(r.change_note) : null, status: String(r.status) as LegalStatus, createdBy: String(r.created_by), createdAt: dateOf(r.created_at)!, updatedAt: dateOf(r.updated_at)!,
    submittedAt: dateOf(r.submitted_at), reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null, reviewedAt: dateOf(r.reviewed_at), reviewNote: r.review_note ? String(r.review_note) : null,
    publishedBy: r.published_by ? String(r.published_by) : null, publishedAt: dateOf(r.published_at), endedAt: dateOf(r.ended_at),
  };
}

export class LegalService {
  private cache = new Map<string, { at: number; v: PublishedLegal | null }>();
  constructor(private readonly cfg: { query: Query; ttlMs?: number; now?: () => number }) {}
  private get now() { return this.cfg.now?.() ?? Date.now(); }
  private q(sql: string, p: unknown[]) { return this.cfg.query(sql, p); }

  /** Every version, newest first (for the staff page). */
  async all(): Promise<LegalVersion[]> {
    return (await this.q(`SELECT * FROM legal_versions ORDER BY slug, locale, version DESC LIMIT 2000`, [])).map(toVersion);
  }
  async get(id: string): Promise<LegalVersion | null> {
    if (!UUID.test(id)) return null;
    const r = (await this.q(`SELECT * FROM legal_versions WHERE id = $1`, [id]))[0];
    return r ? toVersion(r) : null;
  }

  /** The published text for the customer site (English when the chosen language has none). Cached for ttlMs (30 s). */
  async published(slug: string, locale: LegalLocale): Promise<PublishedLegal | null> {
    if (!isLegalSlug(slug)) return null;
    const key = `${slug}:${locale}`;
    const hit = this.cache.get(key);
    if (hit && this.now - hit.at < (this.cfg.ttlMs ?? 30_000)) return hit.v;
    const rows = await this.q(
      `SELECT * FROM legal_versions WHERE slug = $1 AND status = 'published' AND locale = ANY($2::text[]) ORDER BY (locale = $3) DESC LIMIT 1`,
      [slug, locale === 'en' ? ['en'] : [locale, 'en'], locale]);
    const v = rows[0] ? toVersion(rows[0]) : null;
    const out: PublishedLegal | null = v ? { slug: v.slug, locale: v.locale, version: v.version, title: v.title, body: v.body, jurisdiction: v.jurisdiction, effectiveOn: v.effectiveOn, publishedAt: v.publishedAt! } : null;
    this.cache.set(key, { at: this.now, v: out });
    return out;
  }
  /** Which documents have a published English version (for the readiness check). */
  async publishedSlugs(): Promise<Set<string>> {
    return new Set((await this.q(`SELECT DISTINCT slug FROM legal_versions WHERE status = 'published' AND locale = 'en'`, [])).map((r) => String(r.slug)));
  }

  /** A new draft: empty, or copied from an earlier version (to change it). One version in progress per document. */
  async createDraft(staffId: string, slug: unknown, locale: unknown, raw: Parameters<typeof cleanLegalInput>[0]): Promise<Result> {
    if (!isLegalSlug(slug)) return fail(LEGAL_MESSAGES.doc);
    if (locale !== 'en' && locale !== 'bn') return fail(LEGAL_MESSAGES.locale);
    const c = cleanLegalInput(raw);
    if (typeof c === 'string') return fail(c);
    const open = await this.q(`SELECT 1 AS x FROM legal_versions WHERE slug = $1 AND locale = $2 AND status IN ('draft', 'in_review', 'approved')`, [slug, locale]);
    if (open.length) return fail(LEGAL_MESSAGES.open);
    try {
      const r = await this.q(
        `INSERT INTO legal_versions (slug, locale, version, title, body, jurisdiction, effective_on, change_note, created_by)
         SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4, $5, $6::date, $7, $8 FROM legal_versions WHERE slug = $1 AND locale = $2
         RETURNING id`,
        [slug, locale, c.title, c.body, c.jurisdiction, c.effectiveOn, c.changeNote, staffId]);
      return { ok: true, id: String(r[0]!.id) };
    } catch {
      return fail(LEGAL_MESSAGES.open); // two people at once: the version number was taken
    }
  }
  async updateDraft(staffId: string, id: string, raw: Parameters<typeof cleanLegalInput>[0]): Promise<Result> {
    const v = await this.get(id);
    if (!v) return fail(LEGAL_MESSAGES.notFound);
    if (v.createdBy !== staffId) return fail(LEGAL_MESSAGES.author);
    if (v.status !== 'draft') return fail(LEGAL_MESSAGES.state);
    const c = cleanLegalInput(raw);
    if (typeof c === 'string') return fail(c);
    const r = await this.q(`UPDATE legal_versions SET title = $2, body = $3, jurisdiction = $4, effective_on = $5::date, change_note = $6 WHERE id = $1 AND status = 'draft' AND created_by = $7 RETURNING id`,
      [id, c.title, c.body, c.jurisdiction, c.effectiveOn, c.changeNote, staffId]);
    return r.length ? { ok: true, id } : fail(LEGAL_MESSAGES.state);
  }
  async submit(staffId: string, id: string): Promise<Result> {
    const v = await this.get(id);
    if (!v) return fail(LEGAL_MESSAGES.notFound);
    if (v.createdBy !== staffId) return fail(LEGAL_MESSAGES.author);
    const r = await this.q(`UPDATE legal_versions SET status = 'in_review', submitted_at = now(), review_note = NULL WHERE id = $1 AND status = 'draft' RETURNING id`, [id]);
    return r.length ? { ok: true, id } : fail(LEGAL_MESSAGES.state);
  }
  /**
   * An admin approves the text or sends it back to its author with a note (owner, 2026-12-13: the admin's own drafts
   * included). The caller checks `legal.approve`; the database refuses an approval by anyone but an active admin.
   */
  async review(staffId: string, id: string, decision: 'approve' | 'return', note: string): Promise<Result> {
    const v = await this.get(id);
    if (!v) return fail(LEGAL_MESSAGES.notFound);
    const n = note.trim();
    if (n.length > 500 || LINE_HIDDEN.test(n)) return fail(LEGAL_MESSAGES.note);
    if (decision === 'return' && n.length < 5) return fail(LEGAL_MESSAGES.returnNote);
    let r: Record<string, unknown>[];
    try {
      r = decision === 'approve'
        ? await this.q(`UPDATE legal_versions SET status = 'approved', reviewed_by = $2, reviewed_at = now(), review_note = NULLIF($3, '') WHERE id = $1 AND status = 'in_review' RETURNING id`, [id, staffId, n])
        : await this.q(`UPDATE legal_versions SET status = 'draft', reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1 AND status = 'in_review' RETURNING id`, [id, staffId, n]);
    } catch (e) {
      if (/an admin must approve/.test(String((e as Error).message))) return fail(LEGAL_MESSAGES.own);
      throw e;
    }
    return r.length ? { ok: true, id } : fail(LEGAL_MESSAGES.state);
  }
  /** Puts an approved version live and retires the one before it, in one statement (the database checks one live). */
  async publish(staffId: string, id: string): Promise<Result> {
    const v = await this.get(id);
    if (!v) return fail(LEGAL_MESSAGES.notFound);
    if (v.status !== 'approved') return fail(LEGAL_MESSAGES.state);
    let r: Record<string, unknown>[];
    try {
      r = await this.q(
      `WITH target AS (SELECT slug, locale FROM legal_versions WHERE id = $1 AND status = 'approved'),
            old AS (UPDATE legal_versions l SET status = 'superseded', ended_at = now() FROM target t
                     WHERE l.slug = t.slug AND l.locale = t.locale AND l.status = 'published' RETURNING l.id),
            upd AS (UPDATE legal_versions SET status = 'published', published_by = $2, published_at = now() WHERE id = $1 AND status = 'approved' RETURNING id)
       SELECT (SELECT count(*) FROM upd)::int AS n, (SELECT count(*) FROM old)::int AS retired`, [id, staffId]);
    } catch {
      return fail(LEGAL_MESSAGES.state); // another version was published at the same moment
    } finally { this.cache.clear(); }
    return Number(r[0]?.n) === 1 ? { ok: true, id } : fail(LEGAL_MESSAGES.state);
  }
  /** `expected`: the status the caller checked permissions for; the change is refused if it moved on meanwhile. */
  async withdraw(staffId: string, id: string, reason: string, expected?: LegalStatus): Promise<Result> {
    const v = await this.get(id);
    if (!v) return fail(LEGAL_MESSAGES.notFound);
    if (expected && v.status !== expected) return fail(LEGAL_MESSAGES.state);
    const why = reason.trim();
    if (why.length < 5 || why.length > 500 || LINE_HIDDEN.test(why)) return fail(LEGAL_MESSAGES.reason);
    if (v.status === 'draft' && v.createdBy !== staffId) return fail(LEGAL_MESSAGES.author);
    const r = await this.q(`UPDATE legal_versions SET status = 'withdrawn', ended_at = now(), review_note = COALESCE(review_note, $2) WHERE id = $1 AND status IN ('draft', 'approved', 'published') AND status = $3 RETURNING id`, [id, why, v.status]);
    this.cache.clear();
    return r.length ? { ok: true, id } : fail(LEGAL_MESSAGES.state);
  }
}

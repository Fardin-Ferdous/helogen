'use server';
// Production readiness (owner's final brief, 2026-12-12). Admins only (readiness.manage). Every action checks the
// session again, validates its input and is written to the audit log. A "proof checked" sign-off counts as soon as an
// admin makes it; checks are read-only; proof documents are type-checked from their bytes, virus-scanned and stored encrypted.
import { randomBytes, createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { readinessCategory, readinessDocKind, checkDate } from '@helogen/config';
import { inspectFile, encryptFile } from '@helogen/kyc';
import { requireStaff } from '@/lib/session';
import { askMessage } from '@/lib/approval-message';
import { services } from '@/lib/services';
import { runSectionChecks, readinessSections } from '@/lib/readiness';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };
const SAFE = /^[^\u0000-\u001f\u007f<>]*$/;
const done = (id?: string) => { revalidatePath('/readiness'); if (id) revalidatePath(`/readiness/${id}`); };

// At most 6 check runs a minute per admin (checks call outside services: DNS, HTTPS, public blockchain RPCs).
const tries = new Map<string, number[]>();
function limited(staffId: string): boolean {
  const now = Date.now();
  const mine = (tries.get(staffId) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 6) return true;
  tries.set(staffId, [...mine, now]);
  return false;
}

export async function runReadinessChecksAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const id = str(fd, 'category', 40);
  if (limited(staff.id)) return { ok: false, message: 'Too many check runs. Wait a minute, then try again.' };
  if (id === 'all') {
    // Only sections with something on file (or nothing to type): a check of an empty section only says "empty".
    const views = await readinessSections(s);
    const run = views.filter((v) => v.c.checks.length && (v.facts.anything || v.facts.needed === 0));
    const out = await Promise.all(run.map((v) => runSectionChecks(s, v.c, staff.id)));
    await s.staff.audit(staff.id, 'readiness.checks_run', null, { sections: run.map((v) => v.c.id), passed: out.filter((r) => r?.ok).length });
    done();
    return { ok: true, message: `Checked ${run.length} section(s): ${out.filter((r) => r?.ok).length} passed, ${out.filter((r) => r && !r.ok).length} need attention.` };
  }
  const c = readinessCategory(id);
  if (!c || !c.checks.length) return { ok: false, message: 'This section has no automatic check.' };
  const r = await runSectionChecks(s, c, staff.id);
  await s.staff.audit(staff.id, 'readiness.check_run', null, { section: c.id, ok: r?.ok ?? null });
  done(c.id);
  return r?.ok ? { ok: true, message: 'Check passed.' } : { ok: false, message: r?.detail.split(' | ').find(Boolean) ?? 'The check did not pass.' };
}

export async function uploadReadinessDocAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const c = readinessCategory(str(fd, 'category', 40));
  if (!c) return { ok: false, message: 'Pick a section.' };
  const k = readinessDocKind(c.id, str(fd, 'docKind', 40));
  if (!k) return { ok: false, message: 'Pick what kind of document this is.' };
  const title = (str(fd, 'title', 200).trim() || k.label);
  if (title.length < 2 || title.length > 120 || !SAFE.test(title)) return { ok: false, message: 'Title: 2 to 120 characters, no angle brackets.' };
  const reference = str(fd, 'reference', 200).trim();
  if (reference && (reference.length > 120 || !SAFE.test(reference))) return { ok: false, message: 'Reference: up to 120 characters, no angle brackets.' };
  const expiresOn = str(fd, 'expiresOn', 20).trim();
  if (k.expires && !expiresOn) return { ok: false, message: 'This document has an expiry date. Enter it (YYYY-MM-DD).' };
  if (expiresOn && checkDate(expiresOn)) return { ok: false, message: `Expiry date: ${checkDate(expiresOn)}` };
  const f = fd.get('file');
  if (!(f instanceof File) || f.size === 0) return { ok: false, message: 'Attach the document (PDF, JPG or PNG).' };
  if (f.size > 950_000) return { ok: false, message: 'The file is too big. Send a PDF or JPG under 1 MB (compress or split it).' };
  const bytes = Buffer.from(await f.arrayBuffer());
  const kind = inspectFile(bytes);
  if (!kind.ok) return { ok: false, message: 'This file cannot be used. Send a PDF, JPG or PNG.' };
  const scan = await s.payoutFiles.scanner.scan(bytes).catch(() => null);
  if (!scan) return { ok: false, message: 'The virus check is not answering. Try again in a minute.' };
  if (!scan.clean) return { ok: false, message: 'This file did not pass the virus check.' };
  const storageKey = randomBytes(32).toString('hex');
  const aad = `readiness-doc:${storageKey}`;
  const { data, key } = encryptFile(bytes, aad);
  await s.readinessFiles.put(storageKey, data);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = await s.readiness.addDocument({ category: c.id, docKind: k.kind, title, reference: reference || null, storageKey, keySealed: s.payoutFiles.cipher.encrypt(key.toString('base64'), aad), mime: kind.mime, sizeBytes: bytes.length, sha256, expiresOn: expiresOn || null, staffId: staff.id });
  await s.staff.audit(staff.id, 'readiness.document_added', id, { section: c.id, kind: k.kind, sha256, expiresOn: expiresOn || null });
  done(c.id);
  return { ok: true, message: 'Document saved (encrypted). An admin can now confirm it.' };
}

export async function withdrawReadinessDocAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const id = str(fd, 'id', 40);
  const doc = await s.readiness.document(id);
  if (!doc) return { ok: false, message: 'Document not found.' };
  if (!(await s.readiness.withdrawDocument(id, staff.id))) return { ok: false, message: 'This document was already withdrawn.' };
  await s.staff.audit(staff.id, 'readiness.document_withdrawn', id, { section: doc.category, kind: doc.docKind });
  done(doc.category);
  return { ok: true, message: 'Document withdrawn. It stays in the history.' };
}

export async function requestReadinessSignOffAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const category = str(fd, 'category', 40);
  const r = await s.staff.request(staff, 'readiness_verify', { category, action: str(fd, 'action', 10), evidence: str(fd, 'evidence', 400) }, str(fd, 'reason', 500));
  done(category); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function addFindingAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const problem = await s.readiness.addFinding({ ref: str(fd, 'ref', 40), title: str(fd, 'title', 250), severity: str(fd, 'severity', 10), component: str(fd, 'component', 150), note: str(fd, 'note', 2100) }, staff.id);
  if (problem) return { ok: false, message: problem };
  await s.staff.audit(staff.id, 'readiness.finding_added', null, { ref: str(fd, 'ref', 40), severity: str(fd, 'severity', 10) });
  done('pentest');
  return { ok: true, message: 'Finding added.' };
}

export async function setFindingAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('readiness.manage');
  const id = str(fd, 'id', 40); const status = str(fd, 'status', 20);
  const problem = await s.readiness.setFindingStatus(id, status, str(fd, 'note', 2100), staff.id);
  if (problem) return { ok: false, message: problem };
  await s.staff.audit(staff.id, 'readiness.finding_changed', id, { status });
  done('pentest');
  return { ok: true, message: 'Finding updated.' };
}

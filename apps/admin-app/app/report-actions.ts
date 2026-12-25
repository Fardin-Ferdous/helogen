'use server';
// Step 27: make a reconciliation or regulator report. The file is stored as made (who, when, SHA-256) and audited.
import { revalidatePath } from 'next/cache';
import { cleanRegulatory, generateRegulatory, REGULATORY_NAMES } from '@helogen/reports';
import { services } from '@/lib/services';
import { requireStaff } from '@/lib/session';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 40) => String(fd.get(k) ?? '').slice(0, max);

export async function makeRegulatoryAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('regulatory.reports');
  const s = await services();
  if (!s) return { message: 'The Admin CMS needs the database.' };
  const f = cleanRegulatory({ kind: str(fd, 'kind'), from: str(fd, 'from', 10), to: str(fd, 'to', 10), threshold: str(fd, 'threshold', 20), format: str(fd, 'format', 4) });
  if (!f) return { message: 'Pick a report, and a threshold above 0 with up to 2 decimals.' };
  const r = await generateRegulatory(s.query, f, staff.id, () => s.ledger.reconcile());
  await s.staff.audit(staff.id, 'regulatory.generate', r.id, { kind: f.kind, from: f.from, to: f.to, rows: r.rows, problems: r.problems, sha256: r.sha256 });
  revalidatePath('/regulatory');
  const msg = f.kind === 'reconciliation' && r.problems ? `${REGULATORY_NAMES[f.kind]} made: ${r.problems} problem(s) found. Tell the finance lead.` : `${REGULATORY_NAMES[f.kind]} made with ${r.rows} rows.`;
  return { ok: true, message: msg };
}

// What a staff member sees after asking for a sensitive change (owner, 2026-12-13): an admin's own request is in
// effect at once; anyone else's waits for an admin on the Approvals page.
export type AskResult = { ok: true; status?: 'pending' | 'executed'; result?: Record<string, unknown> };

export function askMessage(r: AskResult, waiting = 'Request sent. An admin must approve it on the Approvals page before anything changes.'): string {
  if (r.status !== 'executed') return waiting;
  return r.result && 'error' in r.result ? 'Saved, but it could not be carried out. Use "Try again" on the Approvals page.' : 'Done. The change is in effect now.';
}

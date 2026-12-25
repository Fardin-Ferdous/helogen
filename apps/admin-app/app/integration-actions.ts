'use server';
// API integrations (owner, 2026-12-12). Admins only. Saving a key, turning a service on or off, or removing saved keys
// is in effect as soon as the admin saves it (an admin's own request is approved as it is made; the database checks
// it again). Keys are encrypted at once and never written to the request, the audit log or a page.
import { revalidatePath } from 'next/cache';
import { integrationSlot } from '@helogen/config';
import { requireStaff } from '@/lib/session';
import { askMessage } from '@/lib/approval-message';
import { services } from '@/lib/services';
import { testIntegration } from '@/lib/integration-test';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };

export async function requestIntegrationAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('integrations.manage');
  const slot = integrationSlot(str(fd, 'slot', 50));
  if (!slot) return { ok: false, message: 'Pick a service.' };
  const action = str(fd, 'action', 10);
  const values: Record<string, string> = {};
  // A little more than the field allows, so a value that is too long is refused (not silently cut).
  if (action === 'save') for (const f of slot.fields) values[f.key] = str(fd, `f_${f.key}`, (f.max ?? 300) + 100);
  const r = await s.staff.request(staff, 'integration_settings', { action, slot: slot.id, values }, str(fd, 'reason', 500));
  revalidatePath('/integrations'); revalidatePath('/readiness', 'layout'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

// At most 10 tests a minute per admin (each one calls the outside service).
const tries = new Map<string, number[]>();
export async function testIntegrationAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('integrations.manage');
  const slot = integrationSlot(str(fd, 'slot', 50));
  if (!slot || !slot.testable) return { ok: false, message: 'This service has no connection test.' };
  const now = Date.now();
  const mine = (tries.get(staff.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 10) return { ok: false, message: 'Too many tests. Wait a minute, then try again.' };
  tries.set(staff.id, [...mine, now]);
  const r = await testIntegration(s.integrations, slot.id);
  await s.staff.audit(staff.id, 'integration.test', null, { slot: slot.id, ok: r.ok });
  return r;
}

'use server';
// Website content (Phase 10, step 4). Every action checks the staff member and the content.edit permission itself;
// ContentService checks every text; every change goes to the content history and the audit log.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { services } from '@/lib/services';
import { requireStaff } from '@/lib/session';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 4200) => String(fd.get(k) ?? '').slice(0, max);

export async function saveContentAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('content.edit');
  const s = await services();
  if (!s) return { message: 'The Admin CMS needs the database.' };
  const key = str(fd, 'key', 120);
  const changed: string[] = [];
  for (const locale of ['en', 'bn'] as const) {
    const value = str(fd, `value_${locale}`);
    const shipped = s.content.shipped(locale, key);
    if (shipped === null) return { message: 'This text does not exist.' };
    const current = (await s.content.row(locale, key))?.value ?? shipped;
    if (value.trim() === current.trim()) continue;
    const r = await s.content.set(staff.id, locale, key, value);
    if (!r.ok) return { message: `${locale === 'en' ? 'English' : 'Bangla'}: ${r.message}` };
    if (r.changed) changed.push(locale);
  }
  if (!changed.length) return { message: 'Nothing changed.' };
  await s.staff.audit(staff.id, 'content.changed', key, { languages: changed });
  revalidatePath('/content');
  redirect(`/content/edit?key=${encodeURIComponent(key)}&saved=1`);
}

export async function resetContentAction(fd: FormData): Promise<void> {
  const { staff } = await requireStaff('content.edit');
  const s = await services();
  if (!s) redirect('/content');
  const key = str(fd, 'key', 120);
  const locale = fd.get('locale') === 'bn' ? 'bn' : 'en';
  const r = await s.content.reset(staff.id, locale, key);
  if (r.ok && r.changed) await s.staff.audit(staff.id, 'content.reset', key, { language: locale });
  revalidatePath('/content');
  redirect(`/content/edit?key=${encodeURIComponent(key)}&reset=${locale}`);
}

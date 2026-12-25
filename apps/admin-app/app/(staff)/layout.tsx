import type { ReactNode } from 'react';
import { can } from '@helogen/staff';
import { GROUPS } from '@/lib/nav';
import { staffSite, staffMenu, staffNotices } from '@/lib/site-config';
import { t } from '@helogen/ui';
import { liveContent } from '@/lib/content';
import { requireStaff, portalName } from '@/lib/session';
import { todoCount } from '@/lib/overview';
import { logoutAction } from '../actions';
import { StaffShell } from '../components/staff-shell';

export default async function StaffLayout({ children }: { children: ReactNode }) {
  const { staff } = await requireStaff();
  await liveContent();
  const portal = await portalName();
  // Only links this person may open (each page checks again on the server); then the published menu settings,
  // which can only hide, reorder and rename entries.
  const site = await staffSite();
  const allowed = GROUPS.map((g) => ({ label: g.label, items: g.items.filter((n) => !n.perm || can(staff, n.perm)).map(({ href, label }) => ({ href, label })) })).filter((g) => g.items.length);
  const groups = staffMenu(allowed, site.nav, staff.roles);
  const notices = staffNotices(site.banners).map(({ id, tone, text, href }) => ({ id, tone, text: text.en, href }));
  // The bell: everything waiting in this person's own work queues (the Overview lists them).
  const todo = await todoCount(staff);
  return (
    <StaffShell
      groups={groups}
      brand={portal ? `${t('en', 'brand.company')} ${portal.replace(/ portal$/i, '')}` : t('en', 'brand.admin')}
      notices={notices}
      todo={todo}
      name={staff.name}
      roles={staff.roles.join(', ')}
      signOut={
        <form action={logoutAction}>
          <button type="submit" className="h-btn h-btn--ghost h-btn--md h-btn--full">Sign out</button>
        </form>
      }
    >
      {children}
    </StaffShell>
  );
}

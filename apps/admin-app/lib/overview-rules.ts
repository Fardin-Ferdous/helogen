// Who sees what on the staff Overview (pure rules, tested in test/overview-rules.test.ts). A queue or block shows
// only for the roles whose page it links to; those pages check again on the server.
import { can, type Permission, type Staff } from '@helogen/staff';

export type QueueKey = 'approvals' | 'withdrawals' | 'deposits' | 'nid' | 'tickets' | 'aml' | 'referrals' | 'partners';
export type QueueCounts = Record<QueueKey, number> & { mine: number; amlBlock: number };

/** One work queue: how many items wait, and the page that works them. */
export interface WorkQueue { key: QueueKey; label: string; href: string; count: number; note?: string; urgent?: boolean }

// Who works each queue: the same permission (or role) the queue's own page asks for.
export const QUEUES: readonly { key: QueueKey; label: string; href: string; perm?: Permission; admin?: true }[] = [
  { key: 'approvals', label: 'Requests to approve', href: '/approvals', admin: true },
  { key: 'withdrawals', label: 'Withdrawals to approve', href: '/withdrawals', perm: 'withdrawals.approve' },
  { key: 'deposits', label: 'Bank deposits to check', href: '/deposits?status=review', perm: 'deposits.review' },
  { key: 'nid', label: 'ID checks (NID)', href: '/verifications', perm: 'kyc.documents' },
  { key: 'tickets', label: 'Tickets to answer', href: '/support?status=waiting_support', perm: 'support.tickets' },
  { key: 'aml', label: 'Open AML cases', href: '/aml', perm: 'aml.cases' },
  { key: 'referrals', label: 'Invite rewards to review', href: '/referrals', perm: 'referrals.review' },
  { key: 'partners', label: 'Partner applications', href: '/partners', perm: 'partners.manage' },
];

/** The queues this person works, with their sizes; `mine` = own requests waiting for an admin (not for admins). */
export function visibleQueues(staff: Staff, c: QueueCounts): { queues: WorkQueue[]; mine: number } {
  const admin = staff.status === 'active' && staff.roles.includes('admin');
  const queues = QUEUES.filter((q) => (q.admin ? admin : can(staff, q.perm!))).map((q): WorkQueue => ({
    key: q.key, label: q.label, href: q.href, count: Math.max(0, Math.trunc(c[q.key]) || 0),
    ...(q.key === 'aml' && c.amlBlock > 0 ? { note: `${c.amlBlock} blocking money`, urgent: true } : {}),
  }));
  return { queues, mine: admin ? 0 : Math.max(0, Math.trunc(c.mine) || 0) };
}

/** The bell's number: everything waiting in this person's own queues. */
export function todoOf(queues: readonly WorkQueue[]): number {
  return queues.reduce((sum, q) => sum + q.count, 0);
}

/** The Overview's other blocks, each only for the roles whose page it links to. */
export function overviewBlocks(staff: Staff) {
  return {
    money: can(staff, 'reports.view'),        // links to the money report
    trading: can(staff, 'positions.view'),    // links to open trades and exposure
    customers: can(staff, 'customers.view'),  // links to customer pages (emails masked without customers.personal)
    audit: can(staff, 'audit.view'),          // the audit chain check
    switches: can(staff, 'switches.request'), // the link to the switches page (their state shows to everyone)
  };
}

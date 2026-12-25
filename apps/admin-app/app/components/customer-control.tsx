// One customer control (owner, 2026-12-15), used on the customer page and the copy-trading page. Shown only to the
// roles that may ask for it (CUSTOMER_ACTIONS); the server checks the role again, then the approval engine runs it:
// an admin's own request at once, anyone else's after an admin approves. One waiting request per change is enough.
import type { ReactNode } from 'react';
import { TextField } from '@helogen/ui';
import { CUSTOMER_ACTIONS, type CustomerAction, type Staff } from '@helogen/staff';
import { CUSTOMER_ACTION_LABEL } from '@/lib/customer-control';
import { ActionForm, Submit } from './forms';
import { requestAction } from '../actions';

const DANGER: ReadonlySet<CustomerAction> = new Set(['lock', 'reset_two_step', 'archive_account', 'close_strategy']);

export const mayAsk = (staff: Staff, a: CustomerAction) => staff.status === 'active' && CUSTOMER_ACTIONS[a].some((r) => staff.roles.includes(r));

/** `waiting` holds `${action}:${accountId or strategyId or ''}` for every request still waiting. */
export function CustomerControl({ staff, action, customerId, waiting, note, hidden = {}, children }: {
  staff: Staff; action: CustomerAction; customerId: string; waiting: ReadonlySet<string>; note?: string; hidden?: Record<string, string>; children?: ReactNode;
}) {
  if (!mayAsk(staff, action)) return null;
  const label = CUSTOMER_ACTION_LABEL[action];
  if (waiting.has(`${action}:${hidden.accountId ?? hidden.strategyId ?? ''}`)) return <p className="small">{label}: waiting for an admin. <a href="/approvals">Approvals →</a></p>;
  const admin = staff.roles.includes('admin');
  return (
    <details className="ctl">
      <summary>{label}</summary>
      {note ? <p className="small">{note}</p> : null}
      <ActionForm action={requestAction} className="stack" resetOnOk>
        <input type="hidden" name="kind" value="customer_control" />
        <input type="hidden" name="action" value={action} />
        <input type="hidden" name="customerId" value={customerId} />
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {children}
        <TextField label="Reason (the approver and the audit log see it)" name="reason" maxLength={500} required />
        <Submit variant={DANGER.has(action) ? 'danger' : 'secondary'}>{admin ? label : `Ask to ${label.charAt(0).toLowerCase()}${label.slice(1)}`}</Submit>
      </ActionForm>
    </details>
  );
}

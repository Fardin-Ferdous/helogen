import type { Metadata } from 'next';
import { Card, StatusPill, TextField } from '@helogen/ui';
import { ROLES } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { requestAction, enrollLinkAction } from '../../actions';

export const metadata: Metadata = { title: 'Staff' };

function Roles({ current }: { current?: readonly string[] }) {
  return <span className="row">{ROLES.map((r) => <label key={r} className="check"><input type="checkbox" name="roles" value={r} defaultChecked={current?.includes(r)} /> {r}</label>)}</span>;
}

export default async function StaffPage() {
  const { staff: me } = await requireStaff('staff.manage');
  const s = (await services())!;
  const list = await s.staff.repo.list();
  return (
    <>
      <h1>Staff</h1>
      <p className="small">Only an admin changes staff access, and it applies at once. Nobody can change their own access.</p>
      <Card title="Invite someone">
        <ActionForm action={requestAction}>
          <input type="hidden" name="kind" value="role_change" /><input type="hidden" name="action" value="invite" />
          <div className="grid-2"><TextField label="Work email" name="email" type="email" maxLength={254} /><TextField label="Name" name="name" maxLength={80} /></div>
          <Roles />
          <TextField label="Reason" name="reason" maxLength={500} />
          <div><Submit>Ask to invite</Submit></div>
        </ActionForm>
      </Card>
      <Card title="Team">
        <table className="tbl"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th>Change</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id}>
              <td>{x.name}</td><td>{x.email}</td><td>{x.roles.join(', ')}</td>
              <td><StatusPill tone={x.status === 'active' ? 'success' : x.status === 'invited' ? 'pending' : 'neutral'}>{x.status}</StatusPill></td>
              <td>{x.id === me.id ? <span className="small">You</span> : (
                <div className="stack">
                  <ActionForm action={requestAction} className="inline-form">
                    <input type="hidden" name="kind" value="role_change" /><input type="hidden" name="action" value="roles" /><input type="hidden" name="staffId" value={x.id} />
                    <Roles current={x.roles} /><TextField label="Reason" name="reason" maxLength={500} /><Submit variant="secondary">Ask to change roles</Submit>
                  </ActionForm>
                  <ActionForm action={requestAction} className="inline-form">
                    <input type="hidden" name="kind" value="role_change" /><input type="hidden" name="action" value={x.status === 'disabled' ? 'enable' : 'disable'} /><input type="hidden" name="staffId" value={x.id} />
                    <TextField label="Reason" name="reason" maxLength={500} /><Submit variant="secondary">{x.status === 'disabled' ? 'Ask to enable' : 'Ask to disable'}</Submit>
                  </ActionForm>
                  {x.status === 'invited' ? <ActionForm action={enrollLinkAction} className="inline-form"><input type="hidden" name="staffId" value={x.id} /><Submit variant="ghost">Make key-registration link</Submit></ActionForm> : null}
                </div>
              )}</td>
            </tr>
          ))}</tbody></table>
      </Card>
    </>
  );
}

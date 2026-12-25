import type { Metadata } from 'next';
import { Card, StatusPill, TextField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { SWITCH_LABEL } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestAction } from '../../actions';

export const metadata: Metadata = { title: 'Emergency switches' };
const LABEL = SWITCH_LABEL;

export default async function Switches() {
  await requireStaff('switches.request');
  const s = (await services())!;
  const list = await s.staff.switches();
  return (
    <>
      <h1>Emergency switches</h1>
      <p className="small">Turning a switch on or off needs an admin&apos;s approval. A pause ends by itself after 24 hours unless renewed. The customer site follows within 5 seconds.</p>
      <Card>
        <table className="tbl"><thead><tr><th>Switch</th><th>Now</th><th>Ask to change</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.key}>
              <td>{LABEL[x.key] ?? x.key}</td>
              <td>{x.engaged ? <StatusPill tone="error">ON until {x.until?.toISOString().slice(0, 16).replace('T', ' ')} UTC</StatusPill> : <StatusPill tone="success">Off</StatusPill>}</td>
              <td>
                <ActionForm action={requestAction} className="inline-form">
                  <input type="hidden" name="kind" value="kill_switch" /><input type="hidden" name="key" value={x.key} /><input type="hidden" name="engage" value={x.engaged ? 'false' : 'true'} />
                  <TextField label="Reason" name="reason" maxLength={500} />
                  <Submit variant={x.engaged ? 'secondary' : 'danger'}>{x.engaged ? 'Ask to turn off' : 'Ask to turn on'}</Submit>
                </ActionForm>
              </td>
            </tr>
          ))}</tbody></table>
      </Card>
    </>
  );
}

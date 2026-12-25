// The edit card for one API integration or company record: used by API integrations and Production readiness.
// Secrets are never prefilled (only their mask is shown); every change is recorded as an admin's approved request.
import { Card, TextField } from '@helogen/ui';
import type { IntegrationSlot, IntegrationStore } from '@helogen/config';
import { ActionForm, Submit } from './forms';
import { FocusHere } from './focus-here';
import { requestIntegrationAction } from '../integration-actions';

export function IntegrationEditCard({ slot, view, closeHref, title }: { slot: IntegrationSlot; view: ReturnType<IntegrationStore['view']>; closeHref: string; title?: string }) {
  const off = view?.state === 'off';
  const record = slot.kind === 'record';
  return (
    <Card title={title ?? `Edit ${slot.name}`}><FocusHere />
      <p className="small"><a href={closeHref}>Close</a></p>
      <p className="small">{slot.powers}</p>
      {slot.fields.length ? (
        <ActionForm action={requestIntegrationAction} resetOnOk>
          <input type="hidden" name="slot" value={slot.id} />
          <input type="hidden" name="action" value="save" />
          <div className="grid-2">
            {slot.fields.map((f) => {
              const cur = view?.fields.find((x) => x.key === f.key);
              const max = f.max ?? 300;
              return f.secret
                ? <TextField key={f.key} label={f.label} name={`f_${f.key}`} type="password" autoComplete="off" maxLength={max} required={f.required && !cur?.shown}
                    hint={cur?.shown ? `Now ${cur.shown}. Leave empty to keep it.` : f.hint ?? (f.required ? 'Needed' : 'Optional')} />
                : <TextField key={f.key} label={f.label} name={`f_${f.key}`} defaultValue={cur?.shown ?? ''} maxLength={max} required={f.required} hint={f.hint ?? (f.required ? undefined : 'Optional')} />;
            })}
          </div>
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to save</Submit>
        </ActionForm>
      ) : null}
      {record ? null : (
        <ActionForm action={requestIntegrationAction} className="inline-form">
          <input type="hidden" name="slot" value={slot.id} />
          <input type="hidden" name="action" value={off ? 'enable' : 'disable'} />
          <TextField label="Reason" name="reason" maxLength={500} />
          <Submit variant="secondary">{off ? 'Ask to turn on' : 'Ask to turn off'}</Submit>
        </ActionForm>
      )}
      {slot.fields.length && view?.fields.some((f) => f.source === 'saved') ? (
        <ActionForm action={requestIntegrationAction} className="inline-form">
          <input type="hidden" name="slot" value={slot.id} />
          <input type="hidden" name="action" value="clear" />
          <TextField label="Reason" name="reason" maxLength={500} />
          <Submit variant="danger">{record ? 'Ask to remove saved details' : 'Ask to remove saved keys'}</Submit>
        </ActionForm>
      ) : null}
    </Card>
  );
}

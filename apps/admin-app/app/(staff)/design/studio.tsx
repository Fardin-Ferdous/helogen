'use client';
// Design Studio editor: the approved design settings, a live preview at desktop / tablet / phone width, save draft,
// publish, back to the previous version, restore any earlier version, and saved looks (presets). Built from the
// shared components only. Every value is checked here as you type (same rules as the server) and again on the server.
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Banner, Button, TextField, SelectField, StatusPill } from '@helogen/ui';
import { cleanValue, hint, type DesignField } from '@helogen/content/design';
import { saveDraftAction, publishAction, discardDraftAction, previousAction, restoreAction, savePresetAction, deletePresetAction, type ConfigResult } from '../../site-config-actions';

type Values = Record<string, string>;
export interface StudioVersion { id: string; at: string; by: string; note: string | null; restoredFrom: string | null; values: Values }
export interface StudioPreset { id: string; name: string; shipped: boolean; values: Values }

const DEVICES = { desktop: { w: 1280, h: 820, label: 'Desktop' }, tablet: { w: 820, h: 1000, label: 'Tablet' }, mobile: { w: 390, h: 780, label: 'Mobile' } } as const;
type Device = keyof typeof DEVICES;
const same = (a: Values, b: Values) => JSON.stringify(Object.entries(a).filter(([, v]) => v !== '').sort()) === JSON.stringify(Object.entries(b).filter(([, v]) => v !== '').sort());
const asHex = (v: string | null | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

export function DesignStudio({ scope, fields, groups, published, publishedId, draft, draftNote, versions, presets, canPublish }: {
  scope: 'client' | 'admin'; fields: DesignField[]; groups: Record<string, string>; published: Values; publishedId: string | null;
  draft: Values | null; draftNote: string | null; versions: StudioVersion[]; presets: StudioPreset[]; canPublish: boolean;
}) {
  const router = useRouter();
  const start = draft ?? published;
  const [values, setValues] = useState<Values>(start);
  const [saved, setSaved] = useState<Values>(start);
  const [device, setDevice] = useState<Device>('desktop');
  const [note, setNote] = useState('');
  const [presetName, setPresetName] = useState('');
  const [result, setResult] = useState<ConfigResult | null>(null);
  const [pending, run] = useTransition();
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(800);

  // A new server state (after publish / restore / reload): start from it again.
  const serverKey = `${publishedId ?? ''}|${JSON.stringify(draft)}`;
  const [seenKey, setSeenKey] = useState(serverKey);
  if (seenKey !== serverKey) { setSeenKey(serverKey); setValues(start); setSaved(start); }

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    for (const f of fields) { const v = values[f.id]; if (v && cleanValue(f, v) === null) e[f.id] = hint(f); }
    return e;
  }, [values, fields]);
  const clean = useMemo(() => Object.fromEntries(Object.entries(values).filter(([id, v]) => v !== '' && !errors[id])), [values, errors]);
  const dirty = !same(values, saved);
  const differsFromLive = !same(values, published);

  // Live preview: the complete design goes to the preview frame on every change.
  const send = () => frame.current?.contentWindow?.postMessage({ type: 'helogen-design-preview', design: { values: clean } }, window.location.origin);
  useEffect(send);
  useEffect(() => {
    const onReady = (e: MessageEvent) => { if (e.origin === window.location.origin && (e.data as { type?: string })?.type === 'helogen-design-preview-ready') send(); };
    window.addEventListener('message', onReady);
    return () => window.removeEventListener('message', onReady);
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Leaving the page with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = (fn: () => Promise<ConfigResult>, after?: (r: ConfigResult) => void) => run(async () => {
    const r = await fn();
    setResult(r);
    if (r.ok) { after?.(r); router.refresh(); }
  });
  const set = (id: string, v: string) => setValues((x) => ({ ...x, [id]: v }));
  const d = DEVICES[device];
  const scale = Math.min(1, boxW / d.w);
  const hasErrors = Object.keys(errors).length > 0;

  return (
    <>
      {result ? <Banner tone={result.ok ? 'success' : 'error'} title={result.message}>{result.errors ? <ul>{Object.entries(result.errors).map(([k, m]) => <li key={k}><code>{k}</code>: {m}</li>)}</ul> : null}</Banner> : null}
      <Card title="Preview" actions={
        <div className="row">
          {dirty ? <StatusPill tone="pending">Unsaved changes</StatusPill> : draft ? <StatusPill tone="info">Draft saved</StatusPill> : <StatusPill tone="success">Same as live</StatusPill>}
          {(Object.keys(DEVICES) as Device[]).map((k) => (
            <Button key={k} variant={k === device ? 'primary' : 'secondary'} onClick={() => setDevice(k)} aria-pressed={k === device}>{DEVICES[k].label}</Button>
          ))}
        </div>}>
        <p className="small">{d.label}: {d.w} px wide{scale < 1 ? `, shown at ${Math.round(scale * 100)}%` : ''}. The preview uses the same components and styles as the {scope === 'client' ? 'trader site' : 'staff panel'}; changes show here before you save.</p>
        <div ref={box} style={{ inlineSize: '100%', blockSize: Math.round(d.h * scale), overflow: 'hidden', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)' }}>
          <iframe ref={frame} title={`Design preview, ${d.label}`} src={`/design-preview?scope=${scope}`} onLoad={send}
            style={{ inlineSize: d.w, blockSize: d.h, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', display: 'block' }} />
        </div>
      </Card>

      <Card title="Save and publish">
        <div className="stack">
          {draftNote ? <p className="small">{draftNote}</p> : null}
          <div className="row">
            <Button variant="secondary" loading={pending} disabled={!dirty || hasErrors} onClick={() => act(() => saveDraftAction('design', scope, { values: clean }), () => setSaved(values))}>Save draft</Button>
            {draft ? <Button variant="ghost" disabled={pending} onClick={() => { if (window.confirm('Remove the saved draft? The live look does not change.')) act(() => discardDraftAction('design', scope)); }}>Discard draft</Button> : null}
            <Button variant="ghost" disabled={pending || !dirty} onClick={() => setValues(saved)}>Undo unsaved changes</Button>
          </div>
          {canPublish ? (
            <>
              <TextField label="Note for the history (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
              <div className="row">
                <Button variant="primary" loading={pending} disabled={hasErrors || !differsFromLive} onClick={() => { if (window.confirm(`Publish this look to the ${scope === 'client' ? 'trader site' : 'staff panel'}? Everyone sees it within seconds.`)) act(() => publishAction('design', scope, { values: clean }, note, publishedId), () => setNote('')); }}>Publish</Button>
                {publishedId ? <Button variant="secondary" disabled={pending} onClick={() => { if (window.confirm('Put the previous published version live again?')) act(() => previousAction('design', scope, publishedId)); }}>Back to previous version</Button> : null}
              </div>
            </>
          ) : <p className="small">You can save drafts. An admin with the publish permission puts them live.</p>}
          {hasErrors ? <p className="small">Fix the marked settings first.</p> : null}
        </div>
      </Card>

      {Object.entries(groups).map(([g, title]) => {
        const list = fields.filter((f) => f.group === g);
        if (!list.length) return null;
        return (
          <Card key={g} title={title}>
            <div className="grid-2">
              {list.map((f) => {
                const v = values[f.id] ?? '';
                const changed = v !== '' && v !== (published[f.id] ?? '');
                const label = `${f.label}${changed ? ' (changed)' : ''}`;
                if (f.type === 'choice') {
                  return <SelectField key={f.id} label={label} value={v || f.shipped || ''} onChange={(e) => set(f.id, e.target.value === f.shipped ? '' : e.target.value)}
                    options={f.choices!.map((c) => ({ value: c.value, label: c.label }))} />;
                }
                if (f.type === 'color') {
                  return (
                    <div key={f.id} className="row" style={{ alignItems: 'flex-end', flexWrap: 'nowrap' }}>
                      <div style={{ flex: '1 1 auto', minInlineSize: 0 }}>
                        <TextField label={label} value={v} placeholder={f.shipped ?? 'Shipped mix'} error={errors[f.id]} maxLength={40} spellCheck={false} onChange={(e) => set(f.id, e.target.value)} />
                      </div>
                      <input type="color" aria-label={`${f.label}: pick a colour`} className="h-input" style={{ inlineSize: 48, padding: 4, flex: 'none' }}
                        value={asHex(v) ?? asHex(f.shipped) ?? '#000000'} onChange={(e) => set(f.id, e.target.value)} />
                    </div>
                  );
                }
                return <TextField key={f.id} label={label} value={v.replace(/px$|em$/, '')} inputMode="decimal" placeholder={(f.shipped ?? '').replace(/px$|em$/, '')}
                  hint={f.type === 'px' ? `${f.min}–${f.max} px` : f.type === 'em' ? `${f.min}–${f.max} em` : `${f.min}–${f.max}`} error={errors[f.id]} maxLength={8}
                  onChange={(e) => set(f.id, e.target.value.trim() === '' ? '' : f.type === 'px' ? `${e.target.value.trim()}px` : f.type === 'em' ? `${e.target.value.trim()}em` : e.target.value.trim())} />;
              })}
            </div>
          </Card>
        );
      })}

      <Card title="Saved looks">
        <p className="small">Applying a look changes only the design settings above (not texts, menus or settings). It is not live until you publish.</p>
        <table className="tbl">
          <thead><tr><th>Look</th><th>Settings</th><th /></tr></thead>
          <tbody>{presets.map((p) => (
            <tr key={p.id}>
              <td>{p.name}{p.shipped ? <> <StatusPill tone="neutral">shipped</StatusPill></> : null}</td>
              <td className="small">{Object.keys(p.values).length || 'none (shipped look)'}</td>
              <td className="stack">
                <Button variant="secondary" onClick={() => setValues({ ...p.values })}>Apply</Button>
                {!p.shipped ? <Button variant="ghost" disabled={pending} onClick={() => { if (window.confirm(`Remove the saved look "${p.name}"?`)) act(() => deletePresetAction(p.id)); }}>Remove</Button> : null}
              </td>
            </tr>
          ))}</tbody>
        </table>
        <div className="row" style={{ alignItems: 'flex-end', marginBlockStart: 12 }}>
          <TextField label="Save the settings above as a look" value={presetName} maxLength={40} placeholder="e.g. Custom brand theme" onChange={(e) => setPresetName(e.target.value)} />
          <Button variant="secondary" loading={pending} disabled={hasErrors || presetName.trim().length < 2} onClick={() => act(() => savePresetAction(presetName, { values: clean }), () => setPresetName(''))}>Save look</Button>
        </div>
      </Card>

      <Card title="Version history">
        {!versions.length ? <p className="small">Nothing published yet: the {scope === 'client' ? 'trader site' : 'staff panel'} shows the shipped look.</p> : (
          <table className="tbl">
            <thead><tr><th>Version</th><th>Published</th><th>By</th><th>Note</th><th /></tr></thead>
            <tbody>{versions.map((v, i) => (
              <tr key={v.id}>
                <td className="num">{v.id}{i === 0 ? <> <StatusPill tone="success">live</StatusPill></> : null}</td>
                <td className="small nowrap">{new Date(v.at).toLocaleString('en-GB')}</td>
                <td className="small">{v.by}</td>
                <td className="small">{v.note ?? (v.restoredFrom ? `Restored ${v.restoredFrom}` : '')} · {Object.keys(v.values).length} settings</td>
                <td className="stack">
                  <Button variant="secondary" onClick={() => setValues({ ...v.values })}>Load into editor</Button>
                  {canPublish && i > 0 ? <Button variant="ghost" disabled={pending} onClick={() => { if (window.confirm(`Put version ${v.id} live again?`)) act(() => restoreAction('design', scope, v.id, publishedId)); }}>Restore</Button> : null}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}

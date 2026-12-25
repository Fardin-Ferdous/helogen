import type { Metadata } from 'next';
import { Card } from '@helogen/ui';
import { can } from '@helogen/staff';
import { DESIGN_FIELDS, DESIGN_GROUPS } from '@helogen/content';
import { requireStaff } from '@/lib/session';
import { siteConfig, dynamicOn } from '@/lib/site-config';
import { DesignStudio } from './studio';

export const metadata: Metadata = { title: 'Design Studio' };

// Design Studio (owner's brief, 2026-12-12): staff change approved design values (colours, type, layout sizes,
// motion) of the trader site and of this staff panel. They never edit code or CSS; the components, CSS files and the
// list of settings stay under developer control. Drafts are private; publishing needs design.publish.
export default async function DesignPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('design.edit');
  const scope = (await searchParams).scope === 'admin' ? 'admin' : 'client';
  const svc = await siteConfig();
  const tabs = (
    <div className="row">
      <a className={`h-btn h-btn--${scope === 'client' ? 'primary' : 'secondary'} h-btn--md`} href="/design?scope=client" aria-current={scope === 'client' ? 'page' : undefined}>Trader site</a>
      <a className={`h-btn h-btn--${scope === 'admin' ? 'primary' : 'secondary'} h-btn--md`} href="/design?scope=admin" aria-current={scope === 'admin' ? 'page' : undefined}>Staff panel</a>
    </div>
  );
  if (!svc) return (<><h1>Design Studio</h1><Card><p className="small">The Design Studio needs the database. Start the site with start-dev.cmd.</p></Card></>);
  const canPublish = can(staff, 'design.publish');
  const [state, versions, presets] = await Promise.all([
    svc.editorState('design', scope),
    canPublish || can(staff, 'config.history') ? svc.versions('design', scope, 30) : Promise.resolve([]),
    svc.presets(),
  ]);
  return (
    <>
      <h1>Design Studio</h1>
      <p className="small">Change the colours, fonts, sizes and motion of the {scope === 'client' ? 'trader site' : 'staff panel'}. Empty settings keep the shipped look. Publish puts it live within seconds; every version is kept and can be restored.</p>
      {tabs}
      {!dynamicOn() ? <Card><p className="small">Published looks are switched off on this server (flag site.dynamic_config). You can still prepare drafts.</p></Card> : null}
      <DesignStudio
        scope={scope}
        fields={[...DESIGN_FIELDS]}
        groups={DESIGN_GROUPS}
        published={state.published.values}
        publishedId={state.publishedId}
        draft={state.draft?.values ?? null}
        draftNote={state.draft && state.draftAt ? `Draft saved by ${state.draftBy} on ${state.draftAt.toLocaleString('en-GB')}.` : null}
        versions={versions.map((v) => ({ id: v.id, at: v.at.toISOString(), by: v.byName, note: v.note, restoredFrom: v.restoredFrom, values: ((v.data as { values?: Record<string, string> })?.values) ?? {} }))}
        presets={presets.map((p) => ({ id: p.id, name: p.name, shipped: p.shipped, values: p.config.values }))}
        canPublish={canPublish}
      />
    </>
  );
}

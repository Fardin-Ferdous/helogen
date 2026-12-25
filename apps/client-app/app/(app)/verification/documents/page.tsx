import type { Metadata } from 'next';
import { t, Card, Banner, StatusPill, type MessageKey, type Tone } from '@helogen/ui';
import { KYC_CONFIG } from '@helogen/kyc';
import { requireUser, currentLocale } from '@/lib/session';
import { kyc } from '@/lib/kyc';
import { DocumentForm } from '../forms';
import { dateText } from '../shared';

export const metadata: Metadata = { title: 'Documents' };
const TONE: Record<string, Tone> = { approved: 'success', pending: 'pending', rejected: 'error' };
const STATE: Record<string, string> = { approved: 'done', pending: 'pending', rejected: 'rejected' };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const q = await searchParams;
  const kind = q.kind === 'residence' ? 'residence' : 'identity';
  const k = await kyc();
  if (!k) return <div className="page"><Banner tone="error" title={t(locale, 'kyc.needDb')} /></div>;
  const st = await k.kyc.status(user.id);
  const subs = (await k.kyc.submissions(user.id)).filter((s) => s.kind === kind);
  const docs = await k.kyc.documents(user.id);
  const links = new Map(await Promise.all(docs.filter((d) => d.submissionId).map(async (d) => [d.id, await k.kyc.fileLink(user.id, d.id)] as const)));
  const state = st.steps[kind];
  const ready = st.steps.phone === 'done' && st.steps.profile === 'done';
  return (
    <div className="page">
      <a className="link small back-link" href="/verification">← {t(locale, 'kyc.back')}</a>
      <header className="page__head"><h1>{t(locale, `kyc.step.${kind}`)}</h1><p>{t(locale, kind === 'identity' ? 'kyc.doc.identityLead' : 'kyc.doc.residenceLead')}</p></header>
      <div className="stack">
        {!ready ? <Banner tone="info" title={t(locale, 'err.kyc.steps')} />
          : state === 'done' ? <Banner tone="success" title={t(locale, 'err.kyc.done')} />
          : state === 'pending' ? <Banner tone="pending" title={t(locale, 'kyc.pendingStaff')} />
          : <Card><DocumentForm kind={kind} types={KYC_CONFIG.DOC_TYPES[kind]} /></Card>}
        <Card title={t(locale, 'kyc.doc.history')}>
          {subs.length === 0 ? <p className="small">{t(locale, 'kyc.doc.none')}</p> : (
            <ul className="list">
              {subs.map((s) => (
                <li key={s.id} className="list__row">
                  <div className="stack-tight">
                    <strong>{t(locale, `kyc.doc.${s.docType}` as MessageKey)}</strong>
                    <span className="small">{dateText(locale, s.createdAt)}</span>
                    {s.rejectReason ? <span className="small">{t(locale, 'kyc.reason', { reason: s.rejectReason })}</span> : null}
                    <span className="small">
                      {docs.filter((d) => d.submissionId === s.id).map((d) => links.get(d.id)
                        ? <a key={d.id} href={`/api/kyc/file/${encodeURIComponent(links.get(d.id)!)}`} target="_blank" rel="noopener noreferrer">{t(locale, 'kyc.view')} · {t(locale, `kyc.doc.${d.side}` as MessageKey)} </a> : null)}
                    </span>
                  </div>
                  <StatusPill tone={TONE[s.status]!}>{t(locale, `kyc.state.${STATE[s.status]}` as MessageKey)}</StatusPill>
                  {s.status === 'pending' ? <span className="small">{t(locale, 'kyc.pendingStaff')}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

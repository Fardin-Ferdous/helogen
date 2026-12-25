import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { lookFlags } from '@/lib/look';
import { env } from '@/lib/env';
import { snapshotFile } from '@/lib/terminal/snapshots';
import { isSnapshotId } from '@/lib/terminal/snapshot-file';

// A chart picture a customer shared by link (flag terminal.share). Public: shows only the picture and when it was
// made, never who made it or anything from their account.
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const locale = await currentLocale();
  const title = `${t(locale, 'snap.title')} — ${t(locale, 'brand.site')}`;
  if (!isSnapshotId(id)) return { title };
  const img = `${new URL(env.WEB_ORIGIN).origin}/api/public/snapshots/${id}`;
  return { title, robots: { index: false }, openGraph: { title, images: [img] }, twitter: { card: 'summary_large_image', title, images: [img] } };
}

export default async function SnapshotPage({ params }: Props) {
  const { id } = await params;
  if (!lookFlags().isOn('terminal.share') || !isSnapshotId(id)) notFound();
  const f = await snapshotFile(id).catch(() => null);
  if (!f) notFound();
  const locale = await currentLocale();
  const src = `/api/public/snapshots/${id}`;
  return (
    <main className="auth">
      <div className="auth__card">
        <a className="auth__brand" href="/home"><span className="mark" aria-hidden="true" /> {t(locale, 'brand.site')}</a>
        <h1>{t(locale, 'snap.title')}</h1>
        <p className="auth__lead">{t(locale, 'snap.made', { date: new Date(f.at).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) })}</p>
        <a href={src} target="_blank" rel="noopener"><img src={src} width={f.width} height={f.height} alt={t(locale, 'snap.alt')} style={{ inlineSize: '100%', blockSize: 'auto' }} /></a>
        <a className="h-btn h-btn--primary h-btn--lg h-btn--full" href="/home">{t(locale, 'snap.open')}</a>
      </div>
    </main>
  );
}

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { t } from '@helogen/ui';
import { LEGAL_DOCS, legalBlocks, isLegalSlug, type PublishedLegal } from '@helogen/content';
import { currentLocale } from '@/lib/session';
import { legalService } from '@/lib/legal';

export const metadata: Metadata = { title: 'Legal' };

// A legal document as published on the staff portal (public: no sign-in). Shown as text, never as HTML. Until a
// version is published the page says so: nothing is made up in its place.
export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isLegalSlug(slug)) notFound();
  const locale = await currentLocale();
  const doc = LEGAL_DOCS.find((d) => d.slug === slug)!;
  let v: PublishedLegal | null = null; let failed = false;
  try { v = (await (await legalService())?.published(slug, locale)) ?? null; } catch { failed = true; }
  return (
    <main className="auth auth--doc">
      <article className="auth__card" style={{ maxInlineSize: 760 }}>
        <a className="auth__brand" href="/"><span className="mark" aria-hidden="true" /> {t(locale, 'brand.site')}</a>
        <h1>{v?.title ?? doc.title}</h1>
        {v ? (
          <>
            <p className="auth__lead">{t(locale, 'legal.meta', { version: String(v.version), date: v.effectiveOn, place: v.jurisdiction })}</p>
            {v.locale !== locale ? <p className="auth__lead">{t(locale, 'legal.english')}</p> : null}
            {legalBlocks(v.body).map((b, i) => b.kind === 'ul' ? <ul key={i}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
              : b.kind === 'h2' ? <h2 key={i}>{b.text}</h2> : b.kind === 'h3' ? <h3 key={i}>{b.text}</h3> : <p key={i} style={{ whiteSpace: 'pre-line' }}>{b.text}</p>)}
          </>
        ) : <p className="auth__lead">{t(locale, failed ? 'legal.error' : 'legal.pending')}</p>}
      </article>
    </main>
  );
}

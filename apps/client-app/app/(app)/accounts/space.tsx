// "Trading space" header for My accounts (demo = null: real accounts only, so no demo count) (flag dashboard.space): the page title, a short summary and the Helogen
// wordmark (the final logo, owner 2026-12-15). The Earth and the flying 3D coins are in the background of the whole
// signed-in area. Decorative (aria-hidden). With `photo` (flag profile.photo, owner 2026-12-13) the customer's big
// round profile photo and Edit profile take the logo's place.
import type { ReactNode } from 'react';
import { t } from '@helogen/ui';

type Locale = 'en' | 'bn';

export function SpaceHero({ locale, title, real, demo, twoStep, action, photo }: { locale: Locale; title?: string | null; real: number; demo: number | null; twoStep: boolean; action: ReactNode; photo?: ReactNode }) {
  return (
    <section className="space-hero" aria-labelledby="space-title">
      <div className="space-hero__text">
        <p className="space-hero__eyebrow">{t(locale, 'space.eyebrow')}</p>
        <h1 id="space-title">{title || t(locale, 'acc.title')}</h1>
        <p className="space-hero__lead">{t(locale, 'space.lead')}</p>
        <dl className="space-hero__stats" aria-label={t(locale, 'space.stats')}>
          <div><dt>{t(locale, 'space.real')}</dt><dd className="num">{real}</dd></div>
          {demo === null ? null : <div><dt>{t(locale, 'space.demo')}</dt><dd className="num">{demo}</dd></div>}
          <div><dt>{t(locale, 'space.safety')}</dt><dd data-on={twoStep ? 'true' : 'false'}>{t(locale, twoStep ? 'space.on' : 'space.off')}</dd></div>
        </dl>
        <div className="space-hero__actions">{action}</div>
      </div>
      {photo ? <div className="space-scene space-scene--photo">{photo}</div> : (
        <div className="space-scene" aria-hidden="true">
          <div className="space-scene__halo" />
          <span className="space-scene__crest" aria-hidden="true" />
        </div>
      )}
    </section>
  );
}

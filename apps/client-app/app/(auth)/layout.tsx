import type { ReactNode } from 'react';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { Sky } from '../fx/sky';
import { CoinDrift } from '../fx/coin-drift';
import { lookFlags } from '@/lib/look';
import { LangSwitch } from './lang-switch';
import { SplitMore } from './split-switch';
import { SplitChart } from './split-chart';
import { SplitChart2 } from './split-chart-2';
import './auth-split.css';

const POINTS = ['home.pt.verify', 'home.pt.secure', 'home.pt.money', 'home.pt.insight'] as const;
const RISK = ['home.risk.1', 'home.risk.2', 'home.risk.3', 'home.risk.4', 'home.risk.5'] as const;

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const locale = await currentLocale();
  // Split card (flag auth.split_card, owner 2026-12-15): green gradient panel with the logo, one line, Read more
  // (opens the four promises), an animated price chart, and the full risk warning always shown at the bottom; the form on white. The light theme is set on this part only, so the form uses the
  // light colours.
  if (lookFlags().isOn('auth.split_card')) {
    // The "Risk warning:" label in bold (owner, 2026-12-15); the text itself stays whole.
    const riskText = RISK.map((k) => t(locale, k)).join(' ');
    const cut = riskText.indexOf(':');
    const riskLabel = cut > 0 && cut < 40 ? riskText.slice(0, cut) : '';
    const riskRest = riskLabel ? riskText.slice(cut + 1) : riskText;
    return (
      <main className="auth-split" data-theme="light">
        <div className="auth-split__card">
          <section className="auth-split__panel" aria-labelledby="auth-story-title">
            <span className="auth-split__glow" aria-hidden="true" />
            {lookFlags().isOn('auth.trade_animation_2') ? <SplitChart2 /> : <SplitChart />}
            <div className="auth-split__story">
              <h2 id="auth-story-title" className="auth-split__brand"><a href="/"><img src="/brand/helogen-logo-white.svg" alt={t(locale, 'brand.site')} width={260} height={68} /></a></h2>
              <p className="auth-split__sub">{t(locale, 'home.story.t1')} {t(locale, 'home.story.t2')}</p>
              <SplitMore more={t(locale, 'auth.split.more')} less={t(locale, 'auth.split.less')} points={POINTS.map((k) => t(locale, k))} />
            </div>
            <p className="auth-split__risk">{riskLabel ? <><strong>{riskLabel}:</strong>{riskRest}</> : riskText}</p>
          </section>
          <div className="auth-split__form">
            <div className="auth-split__top"><LangSwitch /></div>
            {children}
          </div>
        </div>
      </main>
    );
  }
  return (
    <>
      <Sky />
      {lookFlags().isOn('fx.coin_drift') ? <CoinDrift /> : null}
      <main className="auth">
        <section className="auth__story" aria-labelledby="auth-story-title">
          <span className="tr-overline">{t(locale, 'home.story.over')}</span>
          <h2 id="auth-story-title" className="auth__headline">
            {t(locale, 'home.story.t1')} <em className="tr-gradient-text">{t(locale, 'home.story.t2')}</em>
          </h2>
          <p className="auth__sub">{t(locale, 'home.story.sub')}</p>
          <ul className="auth__points">
            {POINTS.map((k) => <li key={k}>{t(locale, k)}</li>)}
          </ul>
          <p className="auth__risk">{RISK.map((k) => t(locale, k)).join(' ')}</p>
        </section>
        <div className="auth__card">
          <div className="row row--between">
            <a className="auth__brand" href="/">
              <span className="mark" aria-hidden="true" /> {t(locale, 'brand.site')}
            </a>
            <LangSwitch />
          </div>
          {children}
        </div>
      </main>
    </>
  );
}

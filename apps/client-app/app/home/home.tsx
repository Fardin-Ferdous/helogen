import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { t, Illustration, CoinIcon, type Locale, type MessageKey } from '@helogen/ui';
import { Sky } from '../fx/sky';
import { CoinDrift } from '../fx/coin-drift';
import { HomeNav } from './nav';
import { Globe } from './globe';
import { HomeFoot } from './foot';
import './home.css';

/** Splits a heading into words that rise in one after another (pure CSS; a screen reader reads the whole line). */
function Words({ text, start = 0, className }: { text: string; start?: number; className?: string }) {
  const words = text.split(' ');
  return (
    <span className={className} aria-hidden="true">
      {words.map((w, i) => (
        <Fragment key={i}>
          <span className="hm-word" style={{ '--i': start + i } as CSSProperties}><span>{w}</span></span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </span>
  );
}

const FEATURES: { id: string; title: MessageKey; text: MessageKey; art: ReactNode; size: 'wide' | 'tall' | 'base' }[] = [
  { id: 'acc', title: 'home.f.acc.title', text: 'home.f.acc.text', size: 'wide', art: <Illustration name="coins" size={96} /> },
  { id: 'kyc', title: 'home.f.kyc.title', text: 'home.f.kyc.text', size: 'tall', art: <Illustration name="idcard" size={96} /> },
  { id: 'money', title: 'home.f.money.title', text: 'home.f.money.text', size: 'base', art: <Illustration name="wallet" size={96} /> },
  { id: 'sec', title: 'home.f.sec.title', text: 'home.f.sec.text', size: 'base', art: <Illustration name="shield" size={96} /> },
  { id: 'ins', title: 'home.f.ins.title', text: 'home.f.ins.text', size: 'base', art: <Illustration name="chart" size={96} /> },
  { id: 'help', title: 'home.f.help.title', text: 'home.f.help.text', size: 'base', art: <Illustration name="rocket" size={96} /> },
];
const STEPS = [
  ['home.how.s1.title', 'home.how.s1.text'],
  ['home.how.s2.title', 'home.how.s2.text'],
  ['home.how.s3.title', 'home.how.s3.text'],
] as const;
const CHIPS = [
  ['home.hero.demo', 'home.hero.demoText', 'demo'],
  ['home.chip.kyc', 'home.chip.kycText', 'id'],
  ['home.chip.safe', 'home.chip.safeText', 'lock'],
] as const;
/** Coins floating behind the features: [coin, x, y, depth, size]. Decorative. */
const FLOAT_COINS = [
  ['BTC', '6%', '18%', '60px', 44], ['ETH', '90%', '12%', '20px', 36], ['USDT', '94%', '62%', '80px', 30],
  ['BNB', '3%', '72%', '30px', 28], ['XRP', '50%', '4%', '-40px', 22], ['SOL', '78%', '92%', '40px', 26],
] as const;
const SAFE = ['home.safe.1', 'home.safe.2', 'home.safe.3', 'home.safe.4'] as const;

/** `coins` (flag fx.coin_drift): 3D coins drift behind every section, in place of the flat floating coins. */
export function Home({ locale, coins = false }: { locale: Locale; coins?: boolean }) {
  const tx = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const t1 = tx('home.hero.t1'), t2 = tx('home.hero.t2'), t3 = tx('home.hero.t3');
  const n1 = t1.split(' ').length, n2 = t2.split(' ').length;
  return (
    <div className="hm">
      <a className="hm-skip" href="#main">{tx('home.nav.skip')}</a>
      <Sky />
      {coins ? <CoinDrift /> : null}
      <HomeNav
        brand={tx('brand.site')} name={tx('brand.company')}
        labels={{ main: tx('home.nav.main'), features: tx('home.nav.features'), how: tx('home.nav.how'), safety: tx('home.nav.safety'), signin: tx('home.nav.signin'), open: tx('home.nav.open'), menu: tx('home.nav.menu'), close: tx('home.nav.close') }}
      />

      <main id="main">
        {/* ---------------- Hero ---------------- */}
        <section className="hm-hero" aria-labelledby="hm-title">
          <div className="hm-hero__copy">
            <span className="tr-overline hm-in" style={{ '--d': '80ms' } as CSSProperties}>{tx('home.hero.over')}</span>
            <h1 id="hm-title" className="hm-hero__title">
              <span className="sr-only">{`${t1} ${t2} ${t3}`}</span>
              <Words text={t1} />{' '}
              <Words text={t2} start={n1} className="hm-hero__accent" />
              <br />
              <Words text={t3} start={n1 + n2} className="hm-hero__italic" />
            </h1>
            <p className="hm-hero__lead hm-in" style={{ '--d': '520ms' } as CSSProperties}>{tx('home.hero.lead')}</p>
            <div className="hm-hero__ctas hm-in" style={{ '--d': '640ms' } as CSSProperties}>
              <a className="h-btn h-btn--primary h-btn--lg hm-cta" href="/signup" data-magnetic="0.3">
                {tx('home.hero.cta')}
                <svg className="hm-cta__arrow" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </a>
              <a className="h-btn h-btn--secondary h-btn--lg" href="#how" data-magnetic="0.2">{tx('home.hero.cta2')}</a>
            </div>
          </div>

          {/* The planet: WebGL dots over a CSS glow (the glow alone shows when WebGL is off). */}
          <div className="hm-globe" aria-hidden="true">
            <div className="hm-globe__halo" />
            <div className="hm-globe__body" />
            <Globe className="hm-globe__dots" />
            <div className="hm-globe__rim" />
          </div>
          <ul className="hm-chips" aria-label={tx('home.chip.label')}>
            {CHIPS.map(([title, text, icon], i) => (
              <li key={title} className={`hm-chip hm-chip--${i + 1} hm-in`} style={{ '--d': `${900 + i * 160}ms` } as CSSProperties}>
                <span className={`hm-chip__icon hm-chip__icon--${icon}`} aria-hidden="true" />
                <span><strong>{tx(title)}</strong><small>{tx(text)}</small></span>
              </li>
            ))}
          </ul>

          <a className="hm-scroll" href="#features" aria-label={tx('home.hero.scroll')}>
            <span className="hm-scroll__track" aria-hidden="true"><span /></span>
          </a>
        </section>

        {/* ---------------- Features: bento ---------------- */}
        <section id="features" className="hm-section" aria-labelledby="hm-f-title">
          {coins ? null : <div className="hm-bg3d hm-bg3d--coins" aria-hidden="true">
            {FLOAT_COINS.map(([c, x, y, z, s], i) => <span key={c} className="hm-float" style={{ '--x': x, '--y': y, '--z': z, '--i': i } as CSSProperties}><CoinIcon coin={c} size={s} /></span>)}
          </div>}
          <header className="hm-head" data-reveal suppressHydrationWarning>
            <span className="tr-overline">{tx('home.f.over')}</span>
            <h2 id="hm-f-title" className="hm-h2">{tx('home.f.title')}</h2>
            <p className="hm-lead">{tx('home.f.lead')}</p>
          </header>
          <ul className="hm-bento">
            {FEATURES.map((f, i) => (
              <li key={f.id} className={`hm-tile hm-tile--${f.size} tr-glow-track`} data-reveal suppressHydrationWarning style={{ '--i': i } as CSSProperties}>
                <div className="hm-tile__art" aria-hidden="true">{f.art}</div>
                <h3 className="hm-tile__title">{tx(f.title)}</h3>
                <p className="hm-tile__text">{tx(f.text)}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- How it works: a drawn path ---------------- */}
        <section id="how" className="hm-section hm-how" aria-labelledby="hm-how-title">
          <div className="hm-bg3d hm-bg3d--grid" aria-hidden="true"><div className="hm-floor" /></div>
          <header className="hm-head" data-reveal suppressHydrationWarning>
            <span className="tr-overline">{tx('home.how.over')}</span>
            <h2 id="hm-how-title" className="hm-h2">{tx('home.how.title')}</h2>
          </header>
          <ol className="hm-steps" data-reveal suppressHydrationWarning>
            {STEPS.map(([title, text], i) => (
              <li key={title} className="hm-step" style={{ '--i': i } as CSSProperties}>
                <span className="hm-step__num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="hm-step__title">{tx(title)}</h3>
                <p className="hm-step__text">{tx(text)}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------------- Safety: editorial split ---------------- */}
        <section id="safety" className="hm-section hm-safe" aria-labelledby="hm-safe-title">
          <div className="hm-bg3d hm-bg3d--rings" aria-hidden="true"><span className="hm-ring3d" /><span className="hm-ring3d hm-ring3d--2" /></div>
          <div className="hm-safe__art" aria-hidden="true" data-reveal suppressHydrationWarning>
            <svg viewBox="0 0 240 240" className="hm-rings">
              <circle cx="120" cy="120" r="110" className="hm-rings__c hm-rings__c--1" />
              <circle cx="120" cy="120" r="84" className="hm-rings__c hm-rings__c--2" />
              <circle cx="120" cy="120" r="58" className="hm-rings__c hm-rings__c--3" />
              <path d="M120 84 l30 12 v22 c0 20 -13 33 -30 40 c-17 -7 -30 -20 -30 -40 v-22 Z" className="hm-rings__shield" />
              <path d="M107 120 l9 9 l18 -19" className="hm-rings__tick" pathLength={1} />
            </svg>
          </div>
          <div className="hm-safe__copy">
            <header className="hm-head hm-head--left" data-reveal suppressHydrationWarning>
              <span className="tr-overline">{tx('home.safe.over')}</span>
              <h2 id="hm-safe-title" className="hm-h2">{tx('home.safe.title')}</h2>
              <p className="hm-lead">{tx('home.safe.lead')}</p>
            </header>
            <ul className="hm-safe__list">
              {SAFE.map((k, i) => (
                <li key={k} data-reveal suppressHydrationWarning style={{ '--i': i } as CSSProperties}>
                  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 9.5l3.2 3.2L14 5.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  {tx(k)}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ---------------- Final call ---------------- */}
        <section className="hm-section" aria-labelledby="hm-cta-title">
          <div className="hm-bg3d hm-bg3d--grid" aria-hidden="true"><div className="hm-floor" /></div>
          <div className="hm-final" data-reveal suppressHydrationWarning>
            <h2 id="hm-cta-title" className="hm-final__title">{tx('home.cta.title')}</h2>
            <p className="hm-lead">{tx('home.cta.lead')}</p>
            <div className="hm-hero__ctas hm-hero__ctas--center">
              <a className="h-btn h-btn--primary h-btn--lg" href="/signup" data-magnetic="0.3">{tx('home.hero.cta')}</a>
              <a className="h-btn h-btn--secondary h-btn--lg" href="/login" data-magnetic="0.2">{tx('home.nav.signin')}</a>
            </div>
          </div>
        </section>
      </main>

      <HomeFoot locale={locale} />
    </div>
  );
}


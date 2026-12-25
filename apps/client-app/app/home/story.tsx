import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { HomeSection, PlatformSettings } from '@helogen/content';
import { t, CoinIcon, type Locale, type MessageKey } from '@helogen/ui';
import { Sky } from '../fx/sky';
import { CoinDrift } from '../fx/coin-drift';
import { HomeNav } from './nav';
import { Globe } from './globe';
import { HomeFoot } from './foot';
import { SmoothWheel } from './smooth';
import { TiltCards } from './tilt';
import { Phone3D } from './phone3d';
import { LiveMarkets } from './live-markets';
import { MarketCards } from './market-cards';
import './home.css';
import './story.css';

/**
 * The home page as a scroll story (flag home.story). As you scroll, the pinned hero (the 3D Helogen crest over a
 * giant wordmark) zooms back and fades, the next sections come in with a soft blur and their cards rise one after
 * another, the phone rises into its golden sky, and the page ends on the wordmark again. All motion is CSS
 * scroll-driven animation (no scroll library, no scroll-jacking): browsers without it, reduced motion and light
 * effects simply show every section in place. Only Helogen's own words and art; legal text in full in the footer.
 */
const FEATURES_OLD: { id: string; title: MessageKey; text: MessageKey }[] = [
  { id: 'acc', title: 'home.f.acc.title', text: 'home.f.acc.text' },
  { id: 'kyc', title: 'home.f.kyc.title', text: 'home.f.kyc.text' },
  { id: 'money', title: 'home.f.money.title', text: 'home.f.money.text' },
  { id: 'sec', title: 'home.f.sec.title', text: 'home.f.sec.text' },
  { id: 'ins', title: 'home.f.ins.title', text: 'home.f.ins.text' },
  { id: 'help', title: 'home.f.help.title', text: 'home.f.help.text' },
];
/** With the live market view on: what the product really does today (no claim without a working feature behind it). */
const FEATURES_LIVE: { id: string; title: MessageKey; text: MessageKey }[] = [
  { id: 'markets', title: 'st.f.markets.title', text: 'st.f.markets.text' },
  { id: 'charts', title: 'st.f.charts.title', text: 'st.f.charts.text' },
  { id: 'data', title: 'st.f.data.title', text: 'st.f.data.text' },
  { id: 'sec', title: 'home.f.sec.title', text: 'home.f.sec.text' },
  { id: 'term', title: 'st.f.term.title', text: 'st.f.term.text' },
  { id: 'devices', title: 'st.f.devices.title', text: 'st.f.devices.text' },
];
/** Thin gold line icons for the feature cards (one per card, decorative). */
const FEATURE_ICONS: Record<string, ReactNode> = {
  acc: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5" /><path d="M3 10h18M7 15h4" /></svg>,
  kyc: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.5-1.6 1.7-2.4 3-2.4s2.5.8 3 2.4M14.5 10h4M14.5 13.5h3" /></svg>,
  money: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7.5A2.5 2.5 0 016.5 5H18v3" /><rect x="4" y="8" width="16" height="11" rx="2.5" /><path d="M16 13.5h.01" /><path d="M14 11h6v5h-6a2.5 2.5 0 010-5z" /></svg>,
  sec: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 2.8v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V5.8z" /><path d="M9 12l2 2 4-4" /></svg>,
  ins: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19h16M7 16v-4M11 16V9M15 16v-6M19 16V6" /><path d="M5 9l4-3 4 2 6-4" /></svg>,
  help: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13v-1a7 7 0 0114 0v1" /><rect x="3.5" y="13" width="4" height="6" rx="1.5" /><rect x="16.5" y="13" width="4" height="6" rx="1.5" /><path d="M18.5 19c0 1.4-1.3 2-3 2h-2" /></svg>,
  markets: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5s1.1-6.1 3.5-8.5z" /></svg>,
  charts: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4v3M6 15v5M18 3v4M18 14v6M12 6v4M12 17v3" /><rect x="4" y="7" width="4" height="8" rx="1" /><rect x="10" y="10" width="4" height="7" rx="1" /><rect x="16" y="7" width="4" height="7" rx="1" /></svg>,
  data: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></svg>,
  term: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 9h18M8 13l2 2-2 2M12.5 17H16" /></svg>,
  devices: <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="5" width="13" height="10" rx="1.8" /><path d="M6 19h6M9 15v4" /><rect x="16" y="8" width="5.5" height="11" rx="1.4" /><path d="M18.5 16.5h.5" /></svg>,
};
const STEPS = [
  ['home.how.s1.title', 'home.how.s1.text'],
  ['home.how.s2.title', 'home.how.s2.text'],
  ['home.how.s3.title', 'home.how.s3.text'],
] as const;
const SAFE = ['home.safe.1', 'home.safe.2', 'home.safe.3', 'home.safe.4'] as const;
const MARKET_COINS = ['BTC', 'ETH', 'USDT', 'XAU'] as const;
const PHONE_ROWS = [['XAU', 'XAUUSD'], ['BTC', 'BTCUSD'], ['ETH', 'ETHUSD'], ['EUR', 'EURUSD']] as const;

/** Text set around a circle that turns slowly; the link inside carries the real name. */
function Badge({ text, href, label, icon }: { text: string; href: string; label: string; icon: ReactNode }) {
  return (
    <a className="st-badge" href={href} aria-label={label}>
      <svg className="st-badge__ring" viewBox="0 0 120 120" aria-hidden="true">
        <defs><path id={`st-c-${href.replace(/\W/g, '')}`} d="M60 60 m-46 0 a46 46 0 1 1 92 0 a46 46 0 1 1 -92 0" /></defs>
        <text><textPath href={`#st-c-${href.replace(/\W/g, '')}`}>{text.repeat(2)}</textPath></text>
      </svg>
      <span className="st-badge__dot" aria-hidden="true">{icon}</span>
    </a>
  );
}

const Arrow = () => <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;

const UserStar = () => <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="12" r="6" /><path d="M6 33c0-6.5 5.4-11 12-11 2 0 3.9.4 5.5 1.2" /><path d="M30 24l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z" fill="currentColor" /></svg>;
const ShieldTick = () => <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 4l13 5v10c0 8.5-5.6 14.6-13 17-7.4-2.4-13-8.5-13-17V9z" fill="currentColor" /><path d="M13.5 20l4.5 4.5 8.5-9" fill="none" stroke="#0C0D0F" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export function HomeStory({ locale, coins = false, smooth = false, live = false, sections = ['features', 'how', 'app', 'safety', 'end'], contact = {} }: { locale: Locale; coins?: boolean; smooth?: boolean; live?: boolean; sections?: HomeSection[]; contact?: PlatformSettings['contact'] }) {
  const tx = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const word = tx('brand.company');
  // Sections after the hero, by id, so the staff panel can hide them or change their order (Website settings).
  const SECTIONS: Record<HomeSection, ReactNode> = {
    features: live ? (
      <>
          {/* ---------- 2. Trade without limits: the live market view (flag home.live_markets) ---------- */}
          <section id="markets" className="st-sec st-lm" aria-labelledby="st-lm-title">
            <header className="st-head st-rise">
              <span className="tr-overline">{tx('st.ex.over')}</span>
              <h2 id="st-lm-title" className="st-h2">{tx('st.ex.title')}</h2>
              <p className="st-lead">{tx('st.lm.lead')}</p>
            </header>
            <div className="st-rise"><LiveMarkets /></div>
          </section>
          {/* ---------- 2b. One platform. Every market. ---------- */}
          <section className="st-sec" aria-labelledby="st-every-title">
            <header className="st-head st-rise">
              <span className="tr-overline">{tx('st.every.over')}</span>
              <h2 id="st-every-title" className="st-h2">{tx('st.every.title')}</h2>
              <p className="st-lead">{tx('st.every.lead').split(/(?<=[.।])\s+/).map((s, i) => <Fragment key={i}>{i ? ' ' : null}<span className="st-lead__s">{s}</span></Fragment>)}</p>
            </header>
            <MarketCards />
          </section>
          {/* ---------- 2c. Features ---------- */}
          <section id="features" className="st-sec" aria-labelledby="st-f-title">
            <header className="st-head st-rise">
              <span className="tr-overline">{tx('st.f.over')}</span>
              <h2 id="st-f-title" className="st-h2">{tx('st.f.title')}</h2>
            </header>
            <ul className="st-grid st-grid--top">
              {FEATURES_LIVE.map((f, i) => (
                <li key={f.id} className="st-glass st-feat st-rise" style={{ '--i': i % 3 } as CSSProperties}>
                  <span className="st-feat__ic" aria-hidden="true">{FEATURE_ICONS[f.id]}</span>
                  <h3>{tx(f.title)}</h3>
                  <p>{tx(f.text)}</p>
                </li>
              ))}
            </ul>
          </section>
      </>
    ) : (
      <>
          {/* ---------- 2. Trade without limits: tall cards, moving type, turning badge (live market view off) ---------- */}
          <section id="features" className="st-sec st-ex" aria-labelledby="st-ex-title">
            <div className="st-ex__cards" aria-hidden="true">
              <div className="st-tall st-tall--earth st-rise" style={{ '--i': 0 } as CSSProperties}>
                <div className="st-tall__halo" />
              </div>
              <div className="st-tall st-tall--type st-rise" style={{ '--i': 1 } as CSSProperties}>
                <p className="st-type"><span>{tx('st.ex.big1')}</span><span className="st-type__out">{tx('st.ex.big2')}</span></p>
                <span className="st-tall__arc" />
              </div>
            </div>
            <div className="st-ex__copy">
              <span className="tr-overline st-rise">{tx('st.ex.over')}</span>
              <h2 id="st-ex-title" className="st-h2 st-rise">{tx('st.ex.title')}</h2>
              <Badge text={tx('st.ex.badge')} href="/markets" label={tx('st.ex.over')} icon={<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor" /></svg>} />
              <p className="st-lead st-rise">{tx('st.ex.text')}</p>
              <a className="st-pill st-rise" href="#st-feat-list">{tx('st.ex.more')} <Arrow /></a>
            </div>
            <ul id="st-feat-list" className="st-grid">
              {FEATURES_OLD.map((f, i) => (
                <li key={f.id} className="st-glass st-feat st-rise" style={{ '--i': i % 3 } as CSSProperties}>
                  <span className="st-feat__ic" aria-hidden="true">{FEATURE_ICONS[f.id]}</span>
                  <h3>{tx(f.title)}</h3>
                  <p>{tx(f.text)}</p>
                </li>
              ))}
            </ul>
          </section>
      </>
    ),
    how: (
      <>
          {/* ---------- 3. Steps ---------- */}
          <section id="how" className="st-sec st-how" aria-labelledby="st-how-title">
            <header className="st-head st-rise">
              <span className="tr-overline">{tx('home.how.over')}</span>
              <h2 id="st-how-title" className="st-h2">{tx('home.how.title')}</h2>
            </header>
            <ol className="st-steps">
              {STEPS.map(([title, text], i) => (
                <li key={title} className="st-glass st-step st-rise" style={{ '--i': i } as CSSProperties}>
                  <span className="st-step__num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  <h3>{tx(title)}</h3>
                  <p>{tx(text)}</p>
                </li>
              ))}
            </ol>
          </section>
      </>
    ),
    app: (
      <>
          {/* ---------- 4. Phone over a golden sky ---------- */}
          <section className="st-sec st-app" aria-labelledby="st-app-title">
            <div className="st-app__copy">
              <span className="tr-overline st-rise">{tx('st.app.over')}</span>
              <h2 id="st-app-title" className="st-h2 st-rise">{tx('st.app.title')}</h2>
              <p className="st-app__markets st-rise">
                <span className="st-stack" aria-hidden="true">{MARKET_COINS.map((c) => <CoinIcon key={c} coin={c} size={30} />)}</span>
                {tx('st.app.markets')}
              </p>
              <p className="st-lead st-rise">{tx('st.app.text')}</p>
              {live
                ? <a className="h-btn h-btn--secondary h-btn--lg st-rise" href="#markets">{tx('st.app.view')}</a>
                : <a className="h-btn h-btn--secondary h-btn--lg st-rise" href="#how">{tx('home.nav.how')}</a>}
            </div>
            <div className="st-phone3d__wrap">
              <Phone3D
                label={`${tx('st.app.example')}. ${tx('st.app.turn')}`}
                front={(
              <div className="st-phone__screen">
                <div className="st-phone__top"><span className="mark" aria-hidden="true" /><span>{word}</span></div>
                <p className="st-phone__label">{tx('st.app.balance')}</p>
                <p className="st-phone__bal num">$10,000.00</p>
                <svg className="st-phone__chart" viewBox="0 0 200 80" aria-hidden="true" preserveAspectRatio="none">
                  <defs><linearGradient id="st-ph-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F0B90B" stopOpacity=".45" /><stop offset="1" stopColor="#F0B90B" stopOpacity="0" /></linearGradient></defs>
                  <path d="M0 62 L18 55 L34 58 L52 44 L70 48 L88 34 L106 40 L124 26 L142 30 L160 18 L178 22 L200 10 L200 80 L0 80 Z" fill="url(#st-ph-g)" />
                  <path d="M0 62 L18 55 L34 58 L52 44 L70 48 L88 34 L106 40 L124 26 L142 30 L160 18 L178 22 L200 10" fill="none" stroke="#F0B90B" strokeWidth="2.4" strokeLinejoin="round" />
                </svg>
                <div className="st-phone__btns" aria-hidden="true"><span>{tx('st.app.deposit')}</span><span className="st-phone__btn--gold">{tx('st.app.trade')}</span></div>
                <ul className="st-phone__rows" aria-hidden="true">
                  {PHONE_ROWS.map(([c, sym]) => <li key={sym}><CoinIcon coin={c} size={20} /><span>{sym}</span><i /></li>)}
                </ul>
              </div>
                )}
                back={(
                  <>
                    <span className="st-phone3d__cam"><i /><i /><i /><b /></span>
                    <span className="st-phone3d__crest mark" />
                    <span className="st-phone3d__word">{word}</span>
                  </>
                )}
              />
            </div>
            <div className="st-glass st-app__card st-rise" aria-hidden="true" style={{ '--i': 2 } as CSSProperties}>
              <strong>{tx('st.app.example')}</strong>
              <small>{tx(live ? 'st.app.cardNote' : 'home.hero.chartNote')}</small>
              <span className="st-app__pulse" />
            </div>
          </section>
      </>
    ),
    safety: (
      <>
          {/* ---------- 5. Safety ---------- */}
          <section id="safety" className="st-sec st-safe" aria-labelledby="st-safe-title">
            <header className="st-head st-rise">
              <span className="tr-overline">{tx('home.safe.over')}</span>
              <h2 id="st-safe-title" className="st-h2">{tx('home.safe.title')}</h2>
              <p className="st-lead">{tx('home.safe.lead')}</p>
            </header>
            <ul className="st-safe__list">
              {SAFE.map((k, i) => (
                <li key={k} className="st-glass st-safe__item st-rise" style={{ '--i': i } as CSSProperties}>
                  <span className="st-safe__ic" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 18 18"><path d="M4 9.5l3.2 3.2L14 5.8" pathLength={1} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                  {tx(k)}
                </li>
              ))}
            </ul>
          </section>
      </>
    ),
    end: (
      <>
          {/* ---------- 6. Ending: the wordmark again ---------- */}
          <section className="st-sec st-end" aria-labelledby="st-end-title">
            <p className="st-word st-word--end" aria-hidden="true">{word}</p>
            <div className="st-end__copy st-rise">
              <h2 id="st-end-title" className="st-h2">{tx('home.cta.title')}</h2>
              <p className="st-lead">{tx('st.end.lead')}</p>
              <div className="st-end__ctas">
                <a className="h-btn h-btn--primary h-btn--lg" href="/signup">{tx('home.hero.cta')}</a>
                <a className="h-btn h-btn--secondary h-btn--lg" href="/login">{tx('home.nav.signin')}</a>
              </div>
            </div>
          </section>
      </>
    ),
  };
  return (
    <div className="hm st">
      <a className="hm-skip" href="#main">{tx('home.nav.skip')}</a>
      {smooth ? <SmoothWheel /> : null}
      <TiltCards selector=".st-cut, .st-feat, .st-safe__item" />
      <Sky />
      {/* The turning Earth: fixed behind the whole page. In the hero its glowing horizon passes under the buttons; as
          you scroll it rises to the middle of the screen and stays while the sections pass over it. It can be grabbed
          and spun. */}
      <div className="st-earth" aria-hidden="true">
        <div className="st-earth__halo" />
        <div className="st-earth__body" />
        <Globe className="st-earth__dots" rows={130} dot={420} maxDpr={1} speed={3} drag />
        <div className="st-earth__rim" />
      </div>
      {coins ? <CoinDrift /> : null}
      <HomeNav
        brand={tx('brand.site')} name={tx('brand.company')}
        markets={live}
        labels={{ markets: tx('home.nav.markets'), main: tx('home.nav.main'), features: tx('home.nav.features'), how: tx('home.nav.how'), safety: tx('home.nav.safety'), signin: tx('home.nav.signin'), open: tx('home.nav.open'), menu: tx('home.nav.menu'), close: tx('home.nav.close') }}
      />

      <main id="main">
        {/* ---------- 1. Pinned hero: copy on the left, the wordmark rising behind the Earth, two cards ---------- */}
        <section className="st-hero" aria-labelledby="st-title">
          <div className="st-hero__stage">
            <div className="st-hero__copy">
              <h1 id="st-title" className="st-hero__title">{tx('st.hero.t1')}<br /><em>{tx('st.hero.t2')}</em></h1>
              <p className="st-hero__welcome"><span aria-hidden="true" className="st-hero__rule" />{tx('st.hero.welcome')}<span aria-hidden="true" className="st-hero__rule st-hero__rule--r" /></p>
            </div>
            <ul className="st-hero__cards">
              {([['demo', 'st.card.demo.title', 'st.card.demo.text', '/signup'], ['real', 'st.card.real.title', 'st.card.real.text', '#how']] as const).map(([id, title, text, href], i) => (
                <li key={id} className="st-cut st-hero__card" style={{ '--i': i } as CSSProperties}>
                  <span className="st-hero__ic" aria-hidden="true">{id === 'demo' ? <UserStar /> : <ShieldTick />}</span>
                  <span className="st-hero__cardtext"><strong>{tx(title)}</strong><small>{tx(text)}</small>
                    <a className="st-more" href={href}>{tx(id === 'demo' ? 'st.card.demo.go' : 'st.card.more')} <Arrow /></a></span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {sections.map((id) => <Fragment key={id}>{SECTIONS[id]}</Fragment>)}
      </main>

      <HomeFoot locale={locale} contact={contact} markets={live} />
    </div>
  );
}

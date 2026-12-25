import { t, type Locale, type MessageKey } from '@helogen/ui';

const RISK = ['home.risk.1', 'home.risk.2', 'home.risk.3', 'home.risk.4', 'home.risk.5'] as const;

/** The home page footer: about, links, the full risk warning (never shortened) and rights. */
export function HomeFoot({ locale, contact = {}, markets = false }: { locale: Locale; contact?: { email?: string; phone?: string; address?: string; hours?: string }; markets?: boolean }) {
  const tx = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  // Contact details from the staff panel (Website settings). Shown only once staff have entered them.
  const hasContact = Boolean(contact.email || contact.phone || contact.address || contact.hours);
  return (
    <footer className="hm-foot">
      <div className="hm-foot__top">
        <div className="hm-foot__brand">
          <a className="hm-foot__logo" href="/"><span className="h-brand__mark" aria-hidden="true" />{tx('brand.site')}</a>
          <p>{tx('home.foot.about')}</p>
        </div>
        <nav className="hm-foot__cols" aria-label={tx('home.foot.nav')}>
          <div>
            <h2>{tx('home.foot.product')}</h2>
            <ul>
              {markets ? <li><a href="#markets">{tx('home.nav.markets')}</a></li> : null}
              <li><a href="#features">{tx('home.nav.features')}</a></li>
              <li><a href="#how">{tx('home.nav.how')}</a></li>
              <li><a href="#safety">{tx('home.nav.safety')}</a></li>
            </ul>
          </div>
          <div>
            <h2>{tx('home.foot.account')}</h2>
            <ul>
              <li><a href="/signup">{tx('home.nav.open')}</a></li>
              <li><a href="/login">{tx('home.nav.signin')}</a></li>
              <li><a href="/forgot-password">{tx('home.foot.forgot')}</a></li>
            </ul>
          </div>
          {/* Legal texts as published on the staff portal (a page that is not published yet says so). */}
          <div>
            <h2>{tx('home.foot.legal')}</h2>
            <ul>
              <li><a href="/legal/client-agreement">{tx('legal.name.client')}</a></li>
              <li><a href="/legal/terms">{tx('legal.name.terms')}</a></li>
              <li><a href="/legal/privacy">{tx('legal.name.privacy')}</a></li>
              <li><a href="/legal/risk">{tx('legal.name.risk')}</a></li>
            </ul>
          </div>
          {hasContact ? (
            <div>
              <h2>{tx('notice.contact')}</h2>
              <ul>
                {contact.email ? <li><a href={`mailto:${contact.email}`}>{contact.email}</a></li> : null}
                {contact.phone ? <li><a href={`tel:${contact.phone.replace(/[^+0-9]/g, '')}`}>{contact.phone}</a></li> : null}
                {contact.address ? <li>{contact.address}</li> : null}
                {contact.hours ? <li>{contact.hours}</li> : null}
              </ul>
            </div>
          ) : null}
        </nav>
      </div>
      <p className="hm-foot__risk">{RISK.map((k) => tx(k)).join(' ')}</p>
      <p className="hm-foot__rights">{tx('home.foot.rights', { year: new Date().getFullYear() })}</p>
    </footer>
  );
}

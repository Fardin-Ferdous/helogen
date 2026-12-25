import type { Metadata } from 'next';
import { t, Card, Banner, StatusPill, StateView, formatDateTime, formatTime, formatDate, type Locale } from '@helogen/ui';
import { parseCalendarFilter, parseSymbol, CALENDAR_PERIODS, SYMBOLS, type Snapshot } from '@helogen/insight';
import { requireUser, currentLocale, currentTerminal } from '@/lib/session';
import { MarketLink } from '../market-link';
import { insight } from '@/lib/insight';
import { integrations } from '@/lib/integrations';

export const metadata: Metadata = { title: 'Analytics' };
type Search = Record<string, string | string[] | undefined>;
const TABS = ['calendar', 'views', 'news'] as const;
type Tab = (typeof TABS)[number];
const DHAKA = 'Asia/Dhaka';
/** Dhaka is UTC+6 all year (no daylight saving), so calendar days match the times shown. */
const DHAKA_OFFSET_MIN = 360;

/** Live: nothing to say. Stale: when the saved copy is from. Down: unavailable. */
function SourceNotice({ snap, locale }: { snap: Snapshot<unknown>; locale: Locale }) {
  if (snap.status === 'live') return null;
  if (snap.status === 'stale' && snap.asOf) return <Banner tone="pending" title={t(locale, 'an.stale', { time: formatDateTime(snap.asOf, { locale }) })} />;
  // Say plainly it is the source, not the customer's connection (the default "offline" text would blame their internet).
  return <StateView state="offline" title={t(locale, 'an.down')} message={t(locale, 'an.downText')} />;
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireUser();
  const locale = await currentLocale();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as Tab) : 'calendar';
  const svc = insight();
  const feedOn = (await (await integrations()).get('insight')).on;
  return (
    <div className="page">
      <header className="page__head"><h1>{t(locale, 'an.title')}</h1><p>{t(locale, 'an.lead')}</p></header>
      {!feedOn ? <Banner tone="info" title={t(locale, 'an.test')} /> : null}
      <nav className="h-tabs__list" aria-label={t(locale, 'an.tabs')}>
        {TABS.map((id) => (
          <a key={id} className={`h-tab tab-link${id === tab ? ' h-tab--on' : ''}`} href={`/analytics?tab=${id}`} aria-current={id === tab ? 'page' : undefined}>{t(locale, `an.tab.${id}`)}</a>
        ))}
      </nav>
      {tab === 'calendar' ? <Calendar sp={sp} locale={locale} svc={svc} /> : tab === 'views' ? <Views sp={sp} locale={locale} svc={svc} /> : <News sp={sp} locale={locale} svc={svc} />}
    </div>
  );
}

type Props = { sp: Search; locale: Locale; svc: ReturnType<typeof insight> };

async function Calendar({ sp, locale, svc }: Props) {
  const f = parseCalendarFilter(sp);
  const snap = await svc.calendar(f, DHAKA_OFFSET_MIN);
  const days = new Map<string, typeof snap.items>();
  for (const e of snap.items) {
    const d = formatDate(Date.parse(e.time), { locale, timeZone: DHAKA });
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  const impTone = { high: 'error', medium: 'pending', low: 'neutral' } as const;
  return (
    <>
      <Card>
        <form className="row hist-filter" method="get">
          <input type="hidden" name="tab" value="calendar" />
          <label className="h-field"><span className="h-field__label">{t(locale, 'an.cal.period')}</span>
            <select className="h-input" name="period" defaultValue={f.period}>
              {CALENDAR_PERIODS.map((p) => <option key={p} value={p}>{t(locale, `an.cal.p.${p}`)}</option>)}
            </select></label>
          <label className="h-field"><span className="h-field__label">{t(locale, 'an.cal.importance')}</span>
            <select className="h-input" name="imp" defaultValue={f.importance.length === 3 ? '' : f.importance.join(',')}>
              <option value="">{t(locale, 'an.imp.all')}</option>
              <option value="high">{t(locale, 'an.imp.high')}</option>
              <option value="medium,high">{t(locale, 'an.imp.medium')} + {t(locale, 'an.imp.high')}</option>
              <option value="low">{t(locale, 'an.imp.low')}</option>
            </select></label>
          <label className="h-field"><span className="h-field__label">{t(locale, 'an.cal.country')}</span>
            <select className="h-input" name="country" defaultValue={f.country ?? ''}>
              <option value="">{t(locale, 'an.cal.allCountries')}</option>
              {[...new Set([...snap.countries, ...(f.country ? [f.country] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <button className="h-btn h-btn--secondary h-btn--md" type="submit">{t(locale, 'an.show')}</button>
        </form>
      </Card>
      <SourceNotice snap={snap} locale={locale} />
      {snap.status === 'down' ? null : !snap.items.length ? <StateView state="empty" title={t(locale, 'an.cal.empty')} message={t(locale, 'an.cal.emptyText')} /> : (
        <Card>
          <p className="small">{t(locale, 'an.cal.tz')}</p>
          <div className="h-table-wrap">
            <table className="h-table">
              <caption className="sr-only">{t(locale, 'an.tab.calendar')}</caption>
              <thead><tr><th>{t(locale, 'an.cal.time')}</th><th>{t(locale, 'an.cal.country')}</th><th>{t(locale, 'an.cal.event')}</th><th>{t(locale, 'an.cal.importance')}</th><th className="num">{t(locale, 'an.cal.actual')}</th><th className="num">{t(locale, 'an.cal.forecast')}</th><th className="num">{t(locale, 'an.cal.previous')}</th></tr></thead>
              {[...days.entries()].map(([day, events]) => (
                <tbody key={day}>
                  <tr className="cal-day"><th colSpan={7} scope="colgroup">{day}</th></tr>
                  {events.map((e) => (
                    <tr key={e.id}>
                      <td className="num">{formatTime(Date.parse(e.time), { locale, timeZone: DHAKA })}</td>
                      <td>{e.country} <span className="small">{e.currency}</span></td>
                      <td>{e.title}</td>
                      <td><StatusPill tone={impTone[e.importance]}>{t(locale, `an.imp.${e.importance}`)}</StatusPill></td>
                      <td className="num"><strong>{e.actual ?? '\u2014'}</strong></td>
                      <td className="num">{e.forecast ?? '\u2014'}</td>
                      <td className="num">{e.previous ?? '\u2014'}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

async function Views({ sp, locale, svc }: Props) {
  const choice = await currentTerminal();
  const symbol = parseSymbol(sp.symbol);
  const snap = await svc.views(symbol);
  const dirTone = { buy: 'success', sell: 'error', neutral: 'neutral' } as const;
  return (
    <>
      <Card>
        <form className="row hist-filter" method="get">
          <input type="hidden" name="tab" value="views" />
          <label className="h-field"><span className="h-field__label">{t(locale, 'an.v.symbol')}</span>
            <select className="h-input" name="symbol" defaultValue={symbol ?? ''}>
              <option value="">{t(locale, 'an.v.all')}</option>
              {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select></label>
          <button className="h-btn h-btn--secondary h-btn--md" type="submit">{t(locale, 'an.show')}</button>
        </form>
      </Card>
      <SourceNotice snap={snap} locale={locale} />
      <p className="small">{t(locale, 'an.v.risk')}</p>
      {snap.status === 'down' ? null : !snap.items.length ? <StateView state="empty" title={t(locale, 'an.v.empty')} /> : (
        <div className="grid-2">
          {snap.items.map((v) => (
            <Card key={v.id} title={<span className="row"><span><MarketLink symbol={v.symbol} choice={choice} title={t(locale, 'mkt.tradeOn', { symbol: v.symbol })} /></span><StatusPill tone={dirTone[v.direction]}>{t(locale, `an.v.dir.${v.direction}`)}</StatusPill></span>} headingLevel={2}>
              <div className="stack-tight">
                <strong>{v.title}</strong>
                <p>{v.summary}</p>
                <dl className="view-levels">
                  {v.entry ? <><dt>{t(locale, 'an.v.entry')}</dt><dd className="num">{v.entry}</dd></> : null}
                  {v.targets.length ? <><dt>{t(locale, 'an.v.targets')}</dt><dd className="num">{v.targets.join(' · ')}</dd></> : null}
                  {v.stop ? <><dt>{t(locale, 'an.v.stop')}</dt><dd className="num">{v.stop}</dd></> : null}
                  {v.support.length ? <><dt>{t(locale, 'an.v.support')}</dt><dd className="num">{v.support.join(' · ')}</dd></> : null}
                  {v.resistance.length ? <><dt>{t(locale, 'an.v.resistance')}</dt><dd className="num">{v.resistance.join(' · ')}</dd></> : null}
                </dl>
                <span className="small">{t(locale, `an.v.h.${v.horizon}`)} · {formatDateTime(Date.parse(v.publishedAt), { locale })}</span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

async function News({ sp, locale, svc }: Props) {
  const choice = await currentTerminal();
  const symbol = parseSymbol(sp.symbol);
  const snap = await svc.news(symbol);
  return (
    <>
      <Card>
        <form className="row hist-filter" method="get">
          <input type="hidden" name="tab" value="news" />
          <label className="h-field"><span className="h-field__label">{t(locale, 'an.v.symbol')}</span>
            <select className="h-input" name="symbol" defaultValue={symbol ?? ''}>
              <option value="">{t(locale, 'an.v.all')}</option>
              {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select></label>
          <button className="h-btn h-btn--secondary h-btn--md" type="submit">{t(locale, 'an.show')}</button>
        </form>
      </Card>
      <SourceNotice snap={snap} locale={locale} />
      {snap.status === 'down' ? null : !snap.items.length ? <StateView state="empty" title={t(locale, 'an.n.empty')} /> : (
        <Card>
          <ul className="news-list">
            {snap.items.map((n) => (
              <li key={n.id} className="news-item">
                <span className="small">{formatDateTime(Date.parse(n.publishedAt), { locale })} · {n.source}{n.symbols.length ? <> · {n.symbols.map((s, i) => <span key={s}>{i ? ', ' : ''}<MarketLink symbol={s} choice={choice} /></span>)}</> : null}</span>
                <strong>{n.title}</strong>
                {n.summary ? <p>{n.summary}</p> : null}
                {/* Provider links only after the https + allowed-host check; opened without passing our page or session on. */}
                {n.url ? <a className="link small" href={n.url} target="_blank" rel="noopener noreferrer nofollow external" referrerPolicy="no-referrer">{t(locale, 'an.n.read')} <span className="sr-only">({t(locale, 'an.n.opens')})</span> ↗</a> : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

/**
 * The one InsightService (calendar, analyst views, news) and PerformanceService for this server process.
 * Provider content is cached once for all customers, so customer traffic never reaches the provider.
 * Without INSIGHT_PROVIDER_URL there is no content (no made-up news or calendar): the pages show their empty state.
 */
import { InsightService, HttpInsightProvider, PerformanceService, PerformanceRepo, type InsightProvider } from '@helogen/insight';
import { env } from './env';
import { deps } from './deps';
import { realOnly } from './look';
import { integrations } from './integrations';

const g = globalThis as typeof globalThis & { __helogenInsight3?: InsightService; __helogenPerf4?: Promise<PerformanceService | null> };

// The feed address and key are read from the API integrations page (or INSIGHT_PROVIDER_*) on each fetch, so a feed
// an admin connects is used at once. Without one there is no content.
let built: { sig: string; p: HttpInsightProvider } | null = null;
const provider: InsightProvider = {
  name: 'integrations',
  async fetch(feed) {
    const a = await (await integrations()).get('insight');
    if (!a.on) return [];
    const sig = `${a.values.apiUrl}\n${a.values.apiKey ?? ''}`;
    if (built?.sig !== sig) built = { sig, p: new HttpInsightProvider({ baseUrl: a.values.apiUrl!, apiKey: a.values.apiKey, timeoutMs: 4_000 }) };
    return built.p.fetch(feed);
  },
};

export function insight(): InsightService {
  if (g.__helogenInsight3) return g.__helogenInsight3;
  const hosts = (env.INSIGHT_LINK_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9.-]{3,100}$/.test(h));
  return (g.__helogenInsight3 = new InsightService({
    provider, linkHosts: hosts, timeoutMs: 5_000,
    onRejected: (feed, n) => console.warn(`[insight] ${feed}: ${n} item(s) failed the checks and were dropped`),
  }));
}

export function performance(): Promise<PerformanceService | null> {
  return (g.__helogenPerf4 ??= (async () => {
    const d = await deps();
    // Real accounts only while the dashboard is real-only (flag dashboard.real_only), checked on every call.
    return d.query ? new PerformanceService(new PerformanceRepo(d.query), Date.now, (a) => !realOnly() || a.kind === 'real') : null;
  })());
}

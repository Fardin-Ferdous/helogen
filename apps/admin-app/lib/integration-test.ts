// "Test connection" for the API integrations page: one small, read-only call to the service with the ACTIVE values
// (saved and approved, or from the environment). Never sends a message or money. Every call has a timeout, refuses
// redirects, and the answer shown never contains a key or the provider's own error text.
import { BinanceProvider, BinanceFuturesProvider, HyperliquidProvider, TraderMadeProvider, TwelveDataProvider, SiftingRest, SiftingError, CallBudget } from '@helogen/market';
import { HttpInsightProvider } from '@helogen/insight';
import type { IntegrationStore } from '@helogen/config';

export async function testIntegration(store: IntegrationStore, slot: string): Promise<{ ok: boolean; message: string }> {
  const a = await store.get(slot);
  if (a.off) return { ok: false, message: 'This service is switched off. Turn it on first.' };
  if (!a.on) return { ok: false, message: 'Not connected yet. Save the key first.' };
  const v = a.values;
  const priced = async (p: { fetch(s: readonly string[]): Promise<unknown[]> }, symbol: string) => {
    const q = await p.fetch([symbol]);
    return q.length ? { ok: true, message: `Connected. ${symbol} price received.` } : { ok: false, message: `The service answered but sent no ${symbol} price.` };
  };
  try {
    switch (slot) {
      case 'binance': return await priced(new BinanceProvider({ baseUrl: v.apiUrl }), 'BTCUSDT');
      case 'binance_futures': return await priced(new BinanceFuturesProvider(), 'XAUUSDT');
      case 'hyperliquid': return await priced(new HyperliquidProvider(), 'GBP');
      case 'tradermade': return await priced(new TraderMadeProvider({ apiKey: v.apiKey!, minGapMs: 0 }), 'EURUSD');
      case 'twelvedata': {
        // Opens one stream for up to 8 seconds, asks for EUR/USD, then closes it (uses 1 WebSocket credit).
        const p = new TwelveDataProvider({ apiKey: v.apiKey!, timers: false });
        try {
          for (let i = 0; i < 16; i++) {
            const q = await p.fetch(['EURUSD']).catch(() => []);
            if (q.length) return { ok: true, message: 'Connected. EURUSD price received.' };
            await new Promise((r) => setTimeout(r, 500));
          }
          return { ok: false, message: 'No EURUSD price in 8 seconds. Check the key, and that the plan includes WebSocket streaming.' };
        } finally { p.close(); }
      }
      case 'siftingio': {
        // One quote call (counts as 1 of the month's calls). The answer tells how many calls are left this month.
        const r = new SiftingRest({ apiKey: v.apiKey!, budget: new CallBudget({ monthly: 1, minGapMs: 0 }) });
        try {
          await r.quote('forex', 'EURUSD', 'high');
          return { ok: true, message: `Connected. EURUSD price received. Calls left this month: ${r.callsLeft.toLocaleString('en-US')}.` };
        } catch (e) {
          const code = e instanceof SiftingError ? e.code : 'down';
          return { ok: false, message: code === 'bad_key' ? 'SiftingIO refused the key. Check it and save it again.' : code === 'not_in_plan' ? 'The key works, but its plan does not include forex.' : code === 'rate_limited' ? 'SiftingIO asked to wait (too many calls). Try again in a minute.' : 'Could not reach SiftingIO. Try again later.' };
        }
      }
      case 'insight': await new HttpInsightProvider({ baseUrl: v.apiUrl!, apiKey: v.apiKey, timeoutMs: 5_000 }).fetch('news'); return { ok: true, message: 'Connected. The news feed answered.' };
      case 'email': {
        const res = await fetch('https://api.resend.com/domains', { headers: { authorization: `Bearer ${v.apiKey}` }, signal: AbortSignal.timeout(5_000), redirect: 'error', cache: 'no-store' });
        if (res.ok) return { ok: true, message: 'Connected. Resend accepted the key.' };
        const body = (await res.json().catch(() => null)) as { name?: string } | null;
        // A sending-only key may not list domains, but Resend has recognised it.
        if (res.status === 401 && body?.name === 'restricted_api_key') return { ok: true, message: 'Connected. Resend accepted the key (sending only).' };
        return { ok: false, message: res.status === 401 || res.status === 403 ? 'Resend refused the key. Check it and save it again.' : `Resend answered with an error (${res.status}). Try again later.` };
      }
      default: return { ok: false, message: 'This service has no connection test. Check it by using the feature.' };
    }
  } catch (e) {
    const status = /answered (\d{3})/.exec(String((e as Error).message))?.[1];
    if (status === '401' || status === '403') return { ok: false, message: 'The service refused the key. Check it and save it again.' };
    return { ok: false, message: (e as Error).name === 'TimeoutError' ? 'The service did not answer in time. Try again.' : 'Could not reach the service. Check the address or key, then try again.' };
  }
}

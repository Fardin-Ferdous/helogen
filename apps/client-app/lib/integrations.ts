// Outside-service settings for this server process (API integrations, owner 2026-12-12). Keys an admin saved on the
// Admin portal (encrypted in the database, two-person) win over the environment; a new key is used within 5 seconds.
import { IntegrationStore } from '@helogen/config';
import { deps } from './deps';

const g = globalThis as typeof globalThis & { __helogenIntegrations?: Promise<IntegrationStore>; __helogenIntegrationsReady?: IntegrationStore };
export function integrations(): Promise<IntegrationStore> {
  return (g.__helogenIntegrations ??= (async () => {
    const d = await deps();
    const store = new IntegrationStore({ query: d.query, cipher: d.cipher, onError: (m) => console.warn(`[integrations] ${m}`) });
    await store.refresh();
    g.__helogenIntegrationsReady = store; // for code that must answer without waiting (the Google button)
    return store;
  })());
}

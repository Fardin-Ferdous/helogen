// Writes tokens.css for every app from packages/design-tokens/src/tokens.json. Run: npm run tokens
// The customer site (Helogen Trader) and, since 2026-12-08, the Admin CMS add the layer from src/trader.json (one look).
// Since 2026-12-13 the customer site also adds src/trader-vivid.json (richer colours); the staff portals do not.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildCss, withLayer, trader, clientSiteTokens } from '../packages/design-tokens/src/index.ts';

const base = buildCss();
const outputs: [string, string][] = [
  ['packages/design-tokens/dist/tokens.css', base],
  ['apps/admin-app/app/tokens.css', buildCss(withLayer(trader))],
  ['apps/client-app/app/tokens.css', buildCss(clientSiteTokens())],
];
for (const [out, css] of outputs) {
  mkdirSync(out.slice(0, out.lastIndexOf('/')), { recursive: true });
  writeFileSync(out, css);
  console.log(`wrote ${out}`);
}

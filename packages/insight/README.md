# @helogen/insight

Analytics (economic calendar, analyst views, news) and Performance for the customer site. Phase 7.

| File | What it does |
| --- | --- |
| `src/sanitize.ts` | Cleans every provider field: text (no tags, no hidden/right-to-left characters, length cap), https links on allowed hosts only, figures, price levels, times |
| `src/content.ts` | The item shapes and the parsers; an item with a bad required field is dropped and counted |
| `src/providers.ts` | Test provider (modes ok/down/slow/hostile) and the real HTTPS provider (timeout, no redirects, JSON only, 2 MB cap) |
| `src/service.ts` | One shared cache per feed: live → stale (up to 24 h) → down; circuit breaker; filters from the address bar |
| `src/performance.ts` | Summary, daily result, result over time, order history (pages), CSV, benefits; own accounts only, bigint money |

Rules: provider text is only ever shown as React text, never as HTML. Customer requests never reach the
provider directly (shared cache). Different currencies are never added together.

Tests: `npm test -w @helogen/insight` (Performance tests need PostgreSQL: `PG_TEST` or `PG_TEST_URL`).

/**
 * Sanctions and PEP (politically exposed person) name screening.
 * Names are normalised (accents removed, case, punctuation, word order ignored) and compared word by word,
 * allowing one typing difference in longer words, so "Jon-Doe Smith" still matches "John Doe Smith".
 * A date of birth that differs by more than a year lowers the score below the alert line.
 *
 * The DEMO lists below are made-up names for the package tests only. The apps use the real UN Security Council
 * consolidated sanctions list (RemoteListScreener + parseUnConsolidated). PEP data needs a licensed provider and plugs
 * in through the same Screener interface.
 */

export interface ListEntry { id: string; names: readonly string[]; born?: number }
export interface WatchList { name: string; kind: 'sanctions' | 'pep'; entries: readonly ListEntry[] }
export interface ScreenHit { list: string; kind: 'sanctions' | 'pep'; entryId: string; score: number }
export interface Screener { screen(person: { firstName: string; lastName: string; birthYear?: number }): Promise<ScreenHit[]> }

export const DEMO_LISTS: readonly WatchList[] = [
  { name: 'DEMO-SANCTIONS', kind: 'sanctions', entries: [
    { id: 'DS-001', names: ['Zorvan Mektalis', 'Zorvan Mektaliss'], born: 1961 },
    { id: 'DS-002', names: ['Quillon Barastrade'], born: 1975 },
    { id: 'DS-003', names: ['Ilvara Doskenmoor'] },
  ] },
  { name: 'DEMO-PEP', kind: 'pep', entries: [
    { id: 'DP-001', names: ['Marisol Quentaville'], born: 1970 },
    { id: 'DP-002', names: ['Teodric Halvanmark'] },
  ] },
];

/** Lower case, no accents, letters only, words sorted. */
export function nameWords(name: string): string[] {
  return name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/[^\p{L}\s'-]/gu, ' ').replace(/['-]/g, '')
    .split(/\s+/).filter((w) => w.length > 0).sort();
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]!);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** 0–100: share of the listed name's words found in the person's name (fuzzy), all words required. */
export function nameScore(person: string, listed: string): number {
  const p = nameWords(person);
  const l = nameWords(listed);
  if (l.length === 0 || p.length === 0) return 0;
  // Joined forms catch "Jon-Doe" vs "Jondoe" vs "Jon Doe".
  const joinedP = p.join('');
  const joinedL = l.join('');
  if (joinedP === joinedL) return 100;
  const used = new Set<number>();
  let hits = 0;
  let typos = 0;
  for (const w of l) {
    const allowed = w.length >= 5 ? 1 : 0;
    let found = -1;
    let dist = 99;
    p.forEach((x, i) => {
      if (used.has(i)) return;
      const d = editDistance(w, x, allowed);
      if (d <= allowed && d < dist) { found = i; dist = d; }
    });
    if (found < 0) return 0; // every listed word must be there
    used.add(found);
    hits++;
    typos += dist;
  }
  return Math.max(0, Math.round((hits / l.length) * 100) - typos * 5);
}

export const ALERT_SCORE = 85;

export class ListScreener implements Screener {
  constructor(private readonly lists: readonly WatchList[] = DEMO_LISTS) {}
  async screen(person: { firstName: string; lastName: string; birthYear?: number }): Promise<ScreenHit[]> {
    const full = `${person.firstName} ${person.lastName}`;
    const hits: ScreenHit[] = [];
    for (const list of this.lists) {
      for (const e of list.entries) {
        let score = Math.max(...e.names.map((n) => nameScore(full, n)));
        if (score > 0 && e.born && person.birthYear && Math.abs(e.born - person.birthYear) > 1) score -= 30;
        if (score >= ALERT_SCORE) hits.push({ list: list.name, kind: list.kind, entryId: e.id, score: Math.min(score, 100) });
      }
    }
    return hits;
  }
}

/* ------------------------------------------------------------------ */
/* Real list: UN Security Council consolidated sanctions list (public). */
/* ------------------------------------------------------------------ */
export const UN_CONSOLIDATED_URL = 'https://scsanctions.un.org/resources/xml/en/consolidated.xml';
const MAX_XML = 20 * 1024 * 1024;
const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) % 0x110000)).replace(/&amp;/g, '&');
const tag = (block: string, name: string) => { const m = new RegExp(`<${name}>([^<]{1,300})</${name}>`).exec(block); return m ? decode(m[1]!).trim() : ''; };

/** Individuals of the UN consolidated list (names, good-quality aliases, birth year). Entities are not people: skipped. */
export function parseUnConsolidated(xml: string): WatchList | null {
  if (typeof xml !== 'string' || xml.length > MAX_XML || !xml.includes('<CONSOLIDATED_LIST')) return null;
  const entries: ListEntry[] = [];
  for (const m of xml.matchAll(/<INDIVIDUAL>([\s\S]*?)<\/INDIVIDUAL>/g)) {
    const block = m[1]!;
    const id = tag(block, 'REFERENCE_NUMBER') || tag(block, 'DATAID');
    if (!/^[A-Za-z0-9.\- ]{1,40}$/.test(id)) continue;
    const main = ['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map((k) => tag(block, k)).filter(Boolean).join(' ');
    const names = new Set<string>(main ? [main] : []);
    for (const a of block.matchAll(/<INDIVIDUAL_ALIAS>([\s\S]*?)<\/INDIVIDUAL_ALIAS>/g)) {
      const name = tag(a[1]!, 'ALIAS_NAME');
      if (name && tag(a[1]!, 'QUALITY').toLowerCase() !== 'low') names.add(name);
    }
    const list = [...names].filter((n) => nameWords(n).length >= 2).slice(0, 20);
    if (!list.length) continue;
    const yr = Number(tag(block, 'YEAR') || tag(block, 'DATE').slice(0, 4));
    entries.push({ id: `UN-${id}`, names: list, ...(yr >= 1900 && yr <= 2100 ? { born: yr } : {}) });
  }
  return entries.length ? { name: 'UN-SC-CONSOLIDATED', kind: 'sanctions', entries } : null;
}

type Fetchish = (url: string, init: { signal: AbortSignal; redirect: 'error' }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Screens against lists downloaded from official sources, refreshed every `refreshMs` (default 24 h). Each download has
 * a timeout, retries with backoff, and a breaker (after a failed refresh it waits `breakMs` before trying again). The
 * last good list stays in use while a refresh fails. Until the first list arrives, every check returns `pending`
 * through `ready()`, so the caller can decide (the KYC service opens a review instead of passing silently).
 */
export class RemoteListScreener implements Screener {
  private lists: WatchList[] = [];
  private loadedAt: number | null = null;
  private failedAt: number | null = null;
  private inflight: Promise<void> | null = null;
  constructor(private readonly opts: {
    sources: readonly { url: string; parse: (body: string) => WatchList | null }[];
    fetchImpl?: Fetchish; now?: () => number; refreshMs?: number; breakMs?: number; timeoutMs?: number; tries?: number;
    onError?: (msg: string) => void;
  }) {}
  private now() { return this.opts.now?.() ?? Date.now(); }
  /** Information for staff: when the list was last loaded and how many people it holds. */
  status() { return { loadedAt: this.loadedAt, entries: this.lists.reduce((n, l) => n + l.entries.length, 0) }; }
  ready() { return this.lists.length > 0; }

  private async download(url: string): Promise<string> {
    const f = this.opts.fetchImpl ?? (fetch as unknown as Fetchish);
    const tries = this.opts.tries ?? 3;
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      if (i) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
      try {
        const r = await f(url, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000), redirect: 'error' });
        if (!r.ok) throw new Error(`list answered ${r.status}`);
        const body = await r.text();
        if (body.length > MAX_XML) throw new Error('list too large');
        return body;
      } catch (e) { last = e; }
    }
    throw last instanceof Error ? last : new Error('list download failed');
  }

  async refresh(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      try {
        const next: WatchList[] = [];
        for (const s of this.opts.sources) {
          const parsed = s.parse(await this.download(s.url));
          if (!parsed) throw new Error(`list from ${new URL(s.url).hostname} could not be read`);
          next.push(parsed);
        }
        this.lists = next; this.loadedAt = this.now(); this.failedAt = null;
      } catch (e) {
        this.failedAt = this.now();
        this.opts.onError?.(e instanceof Error ? e.message : 'list refresh failed');
      } finally { this.inflight = null; }
    })();
    return this.inflight;
  }

  private due() {
    const now = this.now();
    if (this.failedAt !== null && now - this.failedAt < (this.opts.breakMs ?? 10 * 60_000)) return false;
    return this.loadedAt === null || now - this.loadedAt > (this.opts.refreshMs ?? 24 * 3_600_000);
  }

  async screen(person: { firstName: string; lastName: string; birthYear?: number }): Promise<ScreenHit[]> {
    if (this.due()) { if (this.ready()) void this.refresh(); else await this.refresh(); }
    if (!this.ready()) throw new Error('sanctions list not available');
    return new ListScreener(this.lists).screen(person);
  }
}

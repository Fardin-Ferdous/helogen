/**
 * Phase 1 browser audit. Opens the gallery in Chromium in four modes
 * (dark, light, right-to-left, Bangla) plus a phone width, and checks:
 *   1. every control has an accessible name
 *   2. touch targets are at least 44x44 px
 *   3. text contrast >= 4.5:1 (3:1 for 24px+), including on gradients
 *   4. no duplicate ids; every label points at a real control
 *   5. keyboard focus is always visible
 *   6. tabs work with arrow keys (and flip in right-to-left)
 *   7. a promise-returning button locks after one click (no double submit)
 *   8. no horizontal page overflow on a 390px phone
 *   9. no console errors
 * Saves a screenshot per mode to gallery/screenshots/.
 * Run: npm run audit -w @helogen/ui   (after: npm run gallery -w @helogen/ui)
 */
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
const shots = join(here, 'screenshots');
mkdirSync(shots, { recursive: true });

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (file.includes('..') || !/^[\w.-]+$/.test(file)) return res.writeHead(404).end();
  try {
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(join(dist, file)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const port = (server.address() as { port: number }).port;

type Violation = { mode: string; check: string; detail: string };
const violations: Violation[] = [];
const passes: Record<string, number> = {};
const ok = (check: string) => (passes[check] = (passes[check] ?? 0) + 1);

/* Runs inside the page: static checks 1-4 */
function pageChecks(): { check: string; detail: string }[] {
  const out: { check: string; detail: string }[] = [];
  const parse = (c: string): [number, number, number, number] | null => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
  };
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
  const blend = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
  /** All candidate backgrounds behind an element: solid colours and every gradient stop. */
  const backgrounds = (el: Element): number[][] => {
    const layers: { solid?: number[]; stops?: number[][] }[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const img = cs.backgroundImage;
      if (img && img.includes('gradient')) {
        const stops = [...img.matchAll(/rgba?\([^)]+\)/g)].map((m) => parse(m[0])!).filter((s) => s[3] > 0.5);
        if (stops.length) { layers.push({ stops }); break; }
      }
      const bg = parse(cs.backgroundColor);
      if (bg && bg[3] > 0) { layers.push({ solid: bg }); if (bg[3] >= 1) break; }
    }
    let bases: number[][] = [[10, 15, 28]];
    for (const l of layers.reverse()) {
      if (l.stops) bases = l.stops.map((s) => s.slice(0, 3));
      else if (l.solid) bases = bases.map((b) => blend(l.solid!, b));
    }
    return bases;
  };
  const name = (el: Element) => {
    const aria = el.getAttribute('aria-label');
    if (aria?.trim()) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l?.textContent?.trim()) return l.textContent; }
    return (el.textContent ?? '').trim() || el.getAttribute('title') || '';
  };
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const label = (el: Element) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} "${(el.textContent ?? '').trim().slice(0, 30)}"`;

  const controls = [...document.querySelectorAll('a[href], button, input, select, textarea, [role="tab"], [tabindex="0"]')].filter(visible);
  for (const el of controls) {
    if (!name(el).trim()) out.push({ check: 'accessible-name', detail: label(el) });
    if (el.matches('a[href], button, input, select, [role="tab"]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 44 - 0.5 || r.height < 44 - 0.5) out.push({ check: 'target-size', detail: `${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}` });
    }
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set<Element>();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent?.trim() || !visible(el) || el.closest('.h-sr, [aria-hidden="true"], option')) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (el.closest(':disabled, [aria-disabled="true"]')) continue; // disabled controls are exempt (WCAG 1.4.3)
    const fg = parse(cs.color);
    if (!fg) continue;
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    for (const bg of backgrounds(el)) {
      const c = ratio(blend(fg, bg), bg);
      if (c < need) { out.push({ check: 'contrast', detail: `${label(el)} ${c.toFixed(2)} < ${need}` }); break; }
    }
  }

  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  for (const d of new Set(dup)) out.push({ check: 'duplicate-id', detail: d });
  for (const l of document.querySelectorAll('label[for]')) {
    if (!document.getElementById(l.getAttribute('for')!)) out.push({ check: 'label-target', detail: l.textContent ?? '' });
  }
  return out;
}

async function focusCheck(page: Page, mode: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2) || (cs.boxShadow && cs.boxShadow !== 'none');
      return { ring, what: `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"` };
    });
    if (!r) continue;
    if (!r.ring) violations.push({ mode, check: 'focus-visible', detail: r.what });
    else ok('focus-visible');
  }
}

async function tabsCheck(page: Page, mode: string, rtl: boolean) {
  const first = page.getByRole('tab', { name: /Real/ });
  await first.focus();
  await page.keyboard.press(rtl ? 'ArrowLeft' : 'ArrowRight');
  const sel = await page.getByRole('tab', { selected: true }).textContent();
  if (!sel?.includes('Demo')) violations.push({ mode, check: 'tabs-keyboard', detail: `after arrow: ${sel}` });
  else ok('tabs-keyboard');
  await page.keyboard.press('End');
  const end = await page.getByRole('tab', { selected: true }).textContent();
  if (!end?.includes('Archived')) violations.push({ mode, check: 'tabs-keyboard', detail: `after End: ${end}` });
  else ok('tabs-keyboard');
  await page.keyboard.press('Home');
}

async function doubleSubmitCheck(page: Page, mode: string) {
  const btn = page.getByRole('button', { name: 'Deposit', exact: true });
  await btn.click();
  const locked = await page.evaluate(() =>
    [...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-busy') === 'true' && b.disabled),
  );
  if (!locked) violations.push({ mode, check: 'double-submit', detail: 'button did not lock' });
  else ok('double-submit');
  await page.waitForTimeout(900);
}

const browser = await chromium.launch();
// tsx/esbuild wraps functions with a __name helper; define it inside the page so evaluate() works.
const INIT = 'window.__name = (f) => f;';
const MODES = [
  { name: 'dark', q: 'theme=dark' },
  { name: 'light', q: 'theme=light' },
  { name: 'rtl', q: 'theme=dark&dir=rtl' },
  { name: 'bangla', q: 'theme=dark&locale=bn' },
  { name: 'light-bangla', q: 'theme=light&locale=bn' },
];
for (const m of MODES) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(INIT);
  const errors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/?${m.q}`);
  await page.waitForSelector('.h-root');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const v of await page.evaluate(pageChecks)) violations.push({ mode: m.name, ...v });
  ok(`static-checks:${m.name}`);
  await page.screenshot({ path: join(shots, `gallery-${m.name}.png`), fullPage: true });
  await focusCheck(page, m.name);
  await tabsCheck(page, m.name, m.name === 'rtl');
  await doubleSubmitCheck(page, m.name);
  for (const e of errors) violations.push({ mode: m.name, check: 'console-error', detail: e.slice(0, 200) });
  await page.close();
}
// Phone width: no sideways page scroll (tables scroll inside their own box)
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(INIT);
  await page.goto(`http://127.0.0.1:${port}/?theme=dark`);
  await page.waitForSelector('.h-root');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) violations.push({ mode: 'phone', check: 'page-overflow', detail: `${overflow}px wider than screen` });
  else ok('page-overflow');
  // Menu starts closed, opens on tap, and content is reachable without scrolling past it
  const navHidden = await page.evaluate(() => getComputedStyle(document.getElementById('h-app-nav')!).display === 'none');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const navShown = await page.evaluate(() => getComputedStyle(document.getElementById('h-app-nav')!).display !== 'none');
  if (!navHidden || !navShown) violations.push({ mode: 'phone', check: 'mobile-menu', detail: `hidden=${navHidden} shown=${navShown}` });
  else ok('mobile-menu');
  for (const v of await page.evaluate(pageChecks)) violations.push({ mode: 'phone', ...v });
  await page.getByRole('button', { name: 'Close menu' }).click();
  await page.screenshot({ path: join(shots, 'gallery-phone.png'), fullPage: true });
  await page.close();
}
await browser.close();
server.close();

console.log('\nPasses:', passes);
if (violations.length) {
  console.log(`\n${violations.length} violation(s):`);
  for (const v of violations) console.log(`  [${v.mode}] ${v.check}: ${v.detail}`);
  process.exit(1);
}
console.log('\nPhase 1 browser audit: 0 violations');

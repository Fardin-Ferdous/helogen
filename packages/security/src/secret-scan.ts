/**
 * Secret scanner (CLAUDE.md #5). Runs locally and in CI before any merge.
 * CI also runs gitleaks; this is the fast, dependency-free first line.
 *
 * A line can be allow-listed with the marker  secret-scan:allow  plus a reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

export interface Finding {
  file: string;
  line: number;
  rule: string;
  preview: string; // masked, never the full secret
}

interface Rule {
  id: string;
  re: RegExp;
  /** Optional extra check on the captured secret (group 1 or whole match). */
  check?: (s: string) => boolean;
}

export function shannonEntropy(s: string): number {
  if (!s) return 0;
  const freq = new Map<string, number>();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

// A value is a placeholder only if it IS a placeholder (whole-value match) or is a
// template/env reference. A real secret that merely contains "test" is still reported.
const PLACEHOLDER_WHOLE =
  /^(?:example|placeholder|changeme|change_me|dummy|sample|password|secret|redacted|x+|\*+|your[_-]?[a-z_-]*(?:key|secret|token|password)?|test[_-]?(?:key|secret|token|password)?)$/i;
const TEMPLATE_REF = /(\$\{|\{\{|<[a-z_-]+>|process\.env|\[REDACTED\])/i;
const PLACEHOLDER = { test: (s: string) => PLACEHOLDER_WHOLE.test(s) || TEMPLATE_REF.test(s) };

export const RULES: readonly Rule[] = [
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/ },
  { id: 'github-token', re: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,})\b/ },
  { id: 'github-fine-grained', re: /\b(github_pat_[A-Za-z0-9_]{60,})\b/ },
  { id: 'slack-token', re: /\b(xox[abprs]-[A-Za-z0-9-]{10,})\b/ },
  { id: 'stripe-live-key', re: /\b((?:sk|rk)_live_[A-Za-z0-9]{20,})\b/ },
  { id: 'google-api-key', re: /\b(AIza[0-9A-Za-z_-]{35})\b/ },
  { id: 'jwt', re: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/ },
  {
    id: 'connection-string-password',
    re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+:([^@\s]{6,})@/,
    check: (s) => !PLACEHOLDER.test(s),
  },
  {
    id: 'generic-secret-assignment',
    re: /(?:secret|token|passw(?:or)?d|api[_-]?key|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']([^"'\s]{16,})["']/i,
    check: (s) => !PLACEHOLDER.test(s) && shannonEntropy(s) >= 3.5,
  },
];

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', '.turbo', 'playwright-report']);
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.pdf', '.zip', '.lock']);
const MAX_BYTES = 1_000_000;

function mask(s: string): string {
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}…${'*'.repeat(6)}(${s.length} chars)`;
}

export function scanText(text: string, file = '<input>'): Finding[] {
  const out: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes('secret-scan:allow')) return;
    for (const rule of RULES) {
      const m = rule.re.exec(line);
      if (!m) continue;
      const captured = m[1] ?? m[0];
      if (rule.check && !rule.check(captured)) continue;
      out.push({ file, line: i + 1, rule: rule.id, preview: mask(captured) });
    }
  });
  return out;
}

export function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (st.isFile() && !SKIP_EXT.has(extname(name).toLowerCase()) && st.size <= MAX_BYTES) yield p;
  }
}

export function scanDir(root: string): Finding[] {
  const findings: Finding[] = [];
  for (const file of walk(root)) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue; // binary
    findings.push(...scanText(text, relative(root, file)));
  }
  return findings;
}

/**
 * Dependency policy (CLAUDE.md #9, roadmap gap #13).
 *
 * Every package.json in the repo must:
 *  - pin exact versions (no ^, ~, *, x, latest, ranges)
 *  - not pull code from git, http(s), file or link URLs
 *  - not use a version on the known-compromised list
 *
 * CI also runs `npm audit` and OSV-Scanner for live advisories. This check is
 * the offline, always-on layer.
 */
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { walk } from './secret-scan.ts';

export interface DepIssue {
  file: string;
  dep: string;
  spec: string;
  problem: string;
}

/** Historically compromised releases (supply-chain incidents). Extend as new ones are published. */
export const KNOWN_BAD: Readonly<Record<string, readonly string[]>> = {
  'event-stream': ['3.3.6'],
  'flatmap-stream': ['0.1.1'],
  'ua-parser-js': ['0.7.29', '0.8.0', '1.0.0'],
  coa: ['2.0.3', '2.0.4', '2.1.1', '2.1.3', '3.0.1', '3.1.3'],
  rc: ['1.2.9', '1.3.9', '2.3.9'],
  'eslint-scope': ['3.7.2'],
};

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const REMOTE = /^(git\+|git:|github:|https?:|file:|link:)/;
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

export function checkManifest(json: unknown, file = 'package.json'): DepIssue[] {
  const issues: DepIssue[] = [];
  if (typeof json !== 'object' || json === null) return [{ file, dep: '-', spec: '-', problem: 'not a JSON object' }];
  const pkg = json as Record<string, unknown>;
  for (const section of SECTIONS) {
    const deps = pkg[section];
    if (deps === undefined) continue;
    if (typeof deps !== 'object' || deps === null) {
      issues.push({ file, dep: section, spec: '-', problem: 'must be an object' });
      continue;
    }
    for (const [name, raw] of Object.entries(deps as Record<string, unknown>)) {
      const spec = String(raw);
      if (spec.startsWith('workspace:')) continue; // internal packages
      if (section === 'peerDependencies') continue; // peers may use ranges by design
      if (REMOTE.test(spec)) issues.push({ file, dep: name, spec, problem: 'remote/git/file source is not allowed' });
      else if (!EXACT.test(spec)) issues.push({ file, dep: name, spec, problem: 'version must be exact (no ^ ~ * ranges or tags)' });
      const bad = KNOWN_BAD[name];
      if (bad?.includes(spec)) issues.push({ file, dep: name, spec, problem: 'known-compromised version' });
    }
  }
  return issues;
}

export function checkRepo(root: string): DepIssue[] {
  const issues: DepIssue[] = [];
  for (const file of walk(root)) {
    if (!file.endsWith('package.json')) continue;
    const rel = relative(root, file);
    try {
      issues.push(...checkManifest(JSON.parse(readFileSync(file, 'utf8')), rel));
    } catch {
      issues.push({ file: rel, dep: '-', spec: '-', problem: 'invalid JSON' });
    }
  }
  return issues;
}

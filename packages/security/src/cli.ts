#!/usr/bin/env node
/**
 * Usage:
 *   tsx packages/security/src/cli.ts secrets [dir]
 *   tsx packages/security/src/cli.ts deps [dir]
 *   tsx packages/security/src/cli.ts all [dir]
 * Exit code 1 when anything is found, so CI blocks the merge.
 */
import { resolve } from 'node:path';
import { scanDir } from './secret-scan.ts';
import { checkRepo } from './deps-policy.ts';

const [cmd = 'all', dirArg = '.'] = process.argv.slice(2);
const root = resolve(dirArg);
let failed = false;

if (cmd === 'secrets' || cmd === 'all') {
  const f = scanDir(root);
  for (const x of f) console.error(`SECRET  ${x.file}:${x.line}  [${x.rule}]  ${x.preview}`);
  console.log(`secret scan: ${f.length} finding(s)`);
  if (f.length) failed = true;
}
if (cmd === 'deps' || cmd === 'all') {
  const d = checkRepo(root);
  for (const x of d) console.error(`DEPS    ${x.file}  ${x.dep}@${x.spec}  ${x.problem}`);
  console.log(`dependency policy: ${d.length} issue(s)`);
  if (d.length) failed = true;
}
if (!['secrets', 'deps', 'all'].includes(cmd)) {
  console.error(`unknown command: ${cmd}`);
  failed = true;
}
process.exit(failed ? 1 : 0);

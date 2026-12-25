// Runs both websites together for development: customer site (3000) and back office (3100), plus the copy, trade, deposit and growth engines.
// Development only. A part that stops on its own (for example the Next.js dev server when the PC runs short of memory)
// is started again after a short wait, at most 5 times in 10 minutes, so one crash does not leave a site down.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

const win = process.platform === 'win32';
const only = process.env.DEV_ONLY?.split(',').map((s) => s.trim()).filter(Boolean); // e.g. DEV_ONLY=site to run one part
let stopping = false;

const run = (name: string, ws: string, script = 'dev') => {
  const starts: number[] = [];
  const box: { p: ChildProcess | null } = { p: null };
  const start = () => {
    starts.push(Date.now());
    const p = spawn(win ? 'npm.cmd' : 'npm', ws ? ['run', script, '-w', ws] : ['run', script], { stdio: ['ignore', 'pipe', 'pipe'], shell: win, env: process.env });
    const out = (d: Buffer) => { for (const line of d.toString().split(/\r?\n/)) if (line.trim()) console.log(`[${name}] ${line}`); };
    p.stdout?.on('data', out); p.stderr?.on('data', out);
    p.on('exit', (code) => {
      console.log(`[${name}] stopped (${code})`);
      if (stopping) return;
      const recent = starts.filter((t) => Date.now() - t < 10 * 60_000);
      if (recent.length >= 5) { console.log(`[${name}] stopped 5 times in 10 minutes; not starting it again. Check the lines above.`); process.exitCode = code ?? 1; return; }
      const wait = 3_000 * recent.length;
      console.log(`[${name}] starting again in ${wait / 1000} s`);
      setTimeout(() => { if (!stopping) start(); }, wait);
    });
    box.p = p;
  };
  start();
  return box;
};

const parts: [string, string, string?][] = [
  ['site', '@helogen/client-app'], ['back-office', '@helogen/admin-app'], ['copy-engine', '', 'copy:worker'], ['trade-engine', '', 'trade:worker'],
  ['deposit-checker', '', 'onchain:worker'], ['growth-engine', '', 'growth:worker'], ['payout-engine', '', 'payout:worker'], ['notify-engine', '', 'notify:worker'],
];
const kids = parts.filter(([name]) => !only || only.includes(name)).map(([name, ws, script]) => run(name, ws, script));
// On Windows the parts run through cmd (shell: true), so kill() would stop only cmd and leave Next.js running:
// taskkill /T stops the whole tree.
const end = (p: ChildProcess) => {
  if (win && p.pid) { try { spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); return; } catch { /* fall back */ } }
  p.kill();
};
const stop = () => { stopping = true; for (const k of kids) if (k.p) end(k.p); process.exit(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);

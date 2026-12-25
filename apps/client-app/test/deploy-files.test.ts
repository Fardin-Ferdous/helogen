/**
 * Deploy images (owner, 2026-12-15). The standalone server does not include public/: a production run of the image
 * layout served 404 for the Helogen logo, the MetaMask fox, every crypto icon and every flag. Each Dockerfile now copies
 * public/ next to server.js, and .dockerignore keeps secrets, local data, logs and installed packages out of the build.
 * Local containers cap their logs: the database log had grown to 63 MB, mostly from test runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

test('each site image ships the standalone server, its static files and its public files (logos, icons, flags)', () => {
  for (const app of ['client-app', 'admin-app']) {
    const d = read(`apps/${app}/Dockerfile`);
    const copies = (from: string, to: string) => new RegExp(`^COPY --from=build --chown=app:app /repo/apps/${app}/${from} \\./${to}$`, 'm');
    assert.match(d, copies('\\.next/standalone', ''), `${app}: standalone server`);
    assert.match(d, copies('\\.next/static', `apps/${app}/\\.next/static`), `${app}: static files`);
    assert.ok(existsSync(new URL(`apps/${app}/public`, root)), `${app} has a public folder`);
    assert.match(d, copies('public', `apps/${app}/public`), `${app}: public files next to server.js`);
    assert.match(d, /^USER 10001:10001$/m, `${app}: runs as a non-root user`);
  }
});

test('the Docker build context leaves out secrets, local data, logs and installed packages, and keeps the source', () => {
  const lines = read('.dockerignore').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const must of ['.git', '.env', '.env.*', 'secrets', '.data', 'logs', '**/node_modules', '**/.next', '**/*.pem', '**/*.key']) {
    assert.ok(lines.includes(must), `.dockerignore lists ${must}`);
  }
  // Nothing a Dockerfile copies may be ignored: the manifests, .npmrc, tsconfig.base.json, packages/ and the app folders
  // (with their committed tokens.css and public/).
  const keep = /^(\*|\*\*|\*\*\/\*|package(-lock)?\.json|\.npmrc|tsconfig\.base\.json|packages\/?|apps\/?|apps\/[^/]+\/?|\*\*\/public\/?|\*\*\/app\/?|\*\*\/\*\.css|\*\*\/tokens\.css)$/;
  assert.deepEqual(lines.filter((l) => keep.test(l)), [], 'source the build needs stays in the context');
});

test('every local container caps its logs at 3 files of 10 MB', () => {
  const c = read('infra/docker/docker-compose.yml').replace(/\r\n/g, '\n');
  const anchor = /^x-logging: &logging\n {2}driver: local\n {2}options:\n {4}max-size: "10m"\n {4}max-file: "3"$/m;
  assert.match(c, anchor, 'one shared cap');
  const services = c.slice(c.indexOf('\nservices:\n')).split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1);
  assert.ok(services.length >= 3, 'postgres, redis and clamav');
  for (const s of services) {
    const name = s.trim().split(':')[0];
    if (!/^ {4}image: /m.test(s)) continue;
    assert.match(s, /^ {4}logging: \*logging$/m, `${name} uses the cap`);
  }
  assert.doesNotMatch(c, /^ {4}logging:\n/m, 'no service sets its own uncapped logging');
});

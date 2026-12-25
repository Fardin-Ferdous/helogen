// Bundles the gallery into gallery/dist/ (index.html + app.js + CSS). Run: npm run gallery -w @helogen/ui
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildCss } from '../../design-tokens/src/index.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(here, 'Gallery.tsx')],
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  minify: false,
  sourcemap: false,
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: join(out, 'app.js'),
  logLevel: 'warning',
});

const tokens = buildCss(); // always current, no need to run `npm run tokens` first
const ui = readFileSync(join(here, '../src/styles/ui.css'), 'utf8');
writeFileSync(join(out, 'styles.css'), `${tokens}\n${ui}\nbody{margin:0}\n`);
writeFileSync(
  join(out, 'index.html'),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'">
<title>Helogen components</title>
<link rel="stylesheet" href="styles.css">
</head>
<body><div id="root"></div><script type="module" src="app.js"></script></body>
</html>
`,
);
console.log('gallery built:', out);

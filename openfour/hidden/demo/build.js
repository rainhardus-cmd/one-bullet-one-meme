// Two pages, into demo/dist: the live vote, and lie.html (cheat the count). They are published in vote/, next to the pages of ../../demo.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../../engine/node_modules/esbuild/lib/main.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('live.js'), here('lie.js')], outdir: here('dist'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning',
});
for (const file of ['live.html', 'lie.html']) copyFileSync(here(file), here(`dist/${file}`));
for (const file of ['style.css', 'dudebomb.svg', 'dudebomb-asleep.svg']) copyFileSync(here(`../../demo/${file}`), here(`dist/${file}`));
for (const end of ['wasm', 'zkey']) copyFileSync(here(`../lib/semaphore/12.${end}`), here(`dist/semaphore-12.${end}`));

// The page of the live vote, into demo/dist. It is published as vote/live.html, next to the pages of ../../demo.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../../engine/node_modules/esbuild/lib/main.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('live.js')], outdir: here('dist'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning',
});
copyFileSync(here('live.html'), here('dist/live.html'));
copyFileSync(here('../../demo/style.css'), here('dist/style.css'));
for (const end of ['wasm', 'zkey']) copyFileSync(here(`../lib/semaphore/12.${end}`), here(`dist/semaphore-12.${end}`));

// The demo page as two files: demo/dist/index.html and vote.js.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../engine/node_modules/esbuild/lib/main.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('vote.js')], outfile: here('dist/vote.js'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning',
});
copyFileSync(here('index.html'), here('dist/index.html'));

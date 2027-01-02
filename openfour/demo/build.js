// Four pages of /vote/, into demo/dist: index.html (the demo), hidden.html (how hidden is a voter), coins.html (who gets
// a real coin's royalty) and real.html (checks a recorded round). The fifth, live.html, comes from ../hidden/demo.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../engine/node_modules/esbuild/lib/main.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('vote.js'), here('coin.js'), here('real.js'), here('spy.js')], outdir: here('dist'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning',
});
for (const file of ['index.html', 'coins.html', 'real.html', 'hidden.html', 'style.css', 'dudebomb.svg', 'dudebomb-asleep.svg']) copyFileSync(here(file), here(`dist/${file}`));

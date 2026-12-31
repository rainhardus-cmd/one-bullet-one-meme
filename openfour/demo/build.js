// The four pages of /vote/, into demo/dist: index.html (the demo), live.html (vote in a real testnet round),
// coins.html (who gets a real coin's royalty) and real.html (checks a recorded round).
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../engine/node_modules/esbuild/lib/main.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('vote.js'), here('live.js'), here('coin.js'), here('real.js')], outdir: here('dist'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning',
});
for (const file of ['index.html', 'live.html', 'coins.html', 'real.html', 'style.css']) copyFileSync(here(file), here(`dist/${file}`));

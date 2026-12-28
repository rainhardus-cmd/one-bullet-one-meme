// The browser build of the same library and verifier code.
import { build } from 'esbuild';

await build({
  entryPoints: ['lib-js/index.js'],
  outfile: 'dist/seal-draw.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  inject: ['scripts/buffer-shim.js'],
  legalComments: 'linked',
});
console.log('wrote dist/seal-draw.js');

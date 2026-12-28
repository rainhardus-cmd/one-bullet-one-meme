// The browser build of the same library and verifier code.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { artifact } from './local.js';

const common = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  inject: ['scripts/buffer-shim.js'],
  legalComments: 'linked',
};
// what the trial page deploys, taken from the compiler's output
const code = name => { const { abi, bytecode } = artifact(name); return { abi: abi.filter(x => x.type === 'constructor'), bytecode: bytecode.object }; };
const contractCode = {
  name: 'contract-code',
  setup(b) {
    b.onResolve({ filter: /^contract-code$/ }, () => ({ path: 'contract-code', namespace: 'code' }));
    b.onLoad({ filter: /.*/, namespace: 'code' }, () => ({
      contents: `export const engineCode=${JSON.stringify(code('SealDrawEngine'))};export const rulesCode=${JSON.stringify(code('DuelRules'))};`,
    }));
  },
};
await build({ ...common, entryPoints: ['lib-js/index.js'], outfile: 'dist/seal-draw.js' });
await build({ ...common, entryPoints: ['web/trial.js'], outfile: 'dist/trial.js', plugins: [contractCode] });
copyFileSync('web/trial.html', 'dist/trial.html');
writeFileSync('dist/verify.html', readFileSync('web/verify.html', 'utf8').replace('../dist/seal-draw.js', './seal-draw.js'));
console.log('wrote dist/seal-draw.js, dist/trial.js, dist/trial.html and dist/verify.html');

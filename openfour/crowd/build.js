// The trial page as two files, trial/dist/crowd.html and trial.js. Run `forge build` here and one folder up first.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../../engine/node_modules/esbuild/lib/main.js';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const artifact = path => JSON.parse(readFileSync(here(path), 'utf8'));
const template = artifact('../out/SealedRoyalty.sol/SealedRoyalty.json');
const setup = artifact('../trial/out/CrowdSetup.sol/CrowdSetup.json');
const code = {
  template: { bytecode: template.bytecode.object, deployedBytecode: template.deployedBytecode.object, immutableReferences: template.deployedBytecode.immutableReferences,
    setupBytecode: setup.bytecode.object },
  setup: { bytecode: setup.bytecode.object, abi: setup.abi },
};
mkdirSync(here('dist'), { recursive: true });
await build({
  entryPoints: [here('web/crowd.js')], outfile: here('dist/crowd.js'), bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, inject: [here('../../engine/scripts/buffer-shim.js')], nodePaths: [here('../../engine/node_modules')],
  legalComments: 'linked', logLevel: 'warning',
  plugins: [{
    name: 'contract-code',
    setup(b) {
      b.onResolve({ filter: /^contract-code$/ }, () => ({ path: 'contract-code', namespace: 'code' }));
      b.onLoad({ filter: /.*/, namespace: 'code' }, () => ({ contents: `export default ${JSON.stringify(code)};` }));
    },
  }],
});
copyFileSync(here('web/crowd.html'), here('dist/crowd.html'));
console.log('wrote crowd/dist/crowd.html and crowd.js');

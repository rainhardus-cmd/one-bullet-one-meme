// lib/template.json: what the compiler makes of the three contracts, for lib/today.js.  forge build --skip test && node scripts/template.js
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function template() {
  return Object.fromEntries(['Seal', 'SemaphoreVerifier', 'SlowFuse'].map((name) => {
    const { abi, bytecode } = JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url)));
    const links = Object.values(bytecode.linkReferences).flatMap((file) => Object.entries(file)).map(([lib, places]) => [lib, places.map((p) => p.start)]);
    return [name, { ...(name === 'SlowFuse' && { abi }), bytecode: bytecode.object, links: Object.fromEntries(links) }];
  }));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(new URL('../lib/template.json', import.meta.url), `${JSON.stringify(template())}\n`);

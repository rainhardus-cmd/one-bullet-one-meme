// The page "Your coin" plays our template on today's BNB Chain. What it plays must be what the compiler makes of src/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { template } from '../scripts/template.js';
import { Today } from '../lib/today.js';

test('lib/template.json is the compiled contracts of this repository', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../lib/template.json', import.meta.url))), JSON.parse(JSON.stringify(template())));
});

test('a refusal that should have come, or one that should not, stops the play', async () => {
  const io = { encodeFunctionData: () => '0x', decodeFunctionResult: () => [1n] }, real = globalThis.fetch;
  let status;
  globalThis.fetch = async () => ({ json: async () => ({ result: [{ calls: [{ status, gasUsed: '0x1', logs: [], returnData: '0x' }] }] }) });
  const today = Object.assign(new Today({ SlowFuse: { abi: [] } }), { core: '0x', base: { number: 1 } });
  const play = (more) => today.play([{ time: 1, calls: [{ step: 'x', from: '0x', io, name: 'x', args: [], ...more }] }]);
  try {
    status = '0x1';
    await play({});
    await assert.rejects(play({ fails: true }), /was not refused/);
    status = '0x0';
    await play({ fails: true });
    await assert.rejects(play({}), /^Error: x:/);
  } finally { globalThis.fetch = real; }
});

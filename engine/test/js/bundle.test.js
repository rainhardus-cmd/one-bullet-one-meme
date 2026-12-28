// The browser build is the same code: load it and open a recorded envelope. Skipped until built.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const file = new URL('../../dist/seal-draw.js', import.meta.url);
test('browser bundle opens a recorded envelope', { skip: !existsSync(file) }, async () => {
  const lib = await import(file);
  const v = JSON.parse(readFileSync(new URL('../vectors/drand.json', import.meta.url), 'utf8'));
  assert.ok(lib.verifyBeacon(v.context.drandRound, v.signature));
  assert.deepEqual(await lib.openEnvelope(v.context, 6, v.cases[1], v.signature), { option: 1 });
  assert.equal(typeof lib.verify, 'function');
});

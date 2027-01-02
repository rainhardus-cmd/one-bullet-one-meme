import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bn254 } from '@noble/curves/bn254';
import { context, read } from '../lib/seal.js';
import { noise, point, rest } from '../demo/scribble.js';

const { real } = JSON.parse(readFileSync(new URL('./seal.json', import.meta.url)));
const signature = real.signature.map(BigInt), affine = ([a, b, c, d]) => bn254.G2.ProjectivePoint.fromAffine({ x: { c0: a, c1: b }, y: { c0: c, c1: d } });

test('numbers made of nonsense are no ballot', () => {
  for (let i = 0; i < 20; i++) assert.throws(() => affine(noise(`x${i}`)).assertValidity());
});

test('a point made of nonsense is valid, the same each time, and always opens to one of four', () => {
  const seen = [0, 0, 0, 0];
  for (let i = 0; i < 40; i++) {
    const text = `you cannot open this ${i}`, u = point(text), { c, nullifier } = rest(text);
    affine(u).assertValidity(); // on the curve, and in the right group
    assert.deepEqual(point(text), u);
    seen[read({ u, c }, signature, context({ chainId: 97, vault: 1, n: 1, nullifier }))]++;
  }
  assert.ok(seen.every((n) => n > 0), String(seen)); // nobody steers it
  assert.equal(seen.reduce((a, b) => a + b), 40);
});

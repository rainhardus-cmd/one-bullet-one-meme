import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyBeacon, decrypt32 } from '../../engine/lib-js/drand.js';
import { getBytes, randomBytes } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { seal } from '../scripts/seal-with-sigma.js';
import { sigmaFor } from '../scripts/open.js';

const v = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)));

test('the vectors use a real drand signature', () => {
  assert.equal(verifyBeacon(v.drandRound, v.signature), true);
});

test('sigma comes from the ciphertext and the signature', () => {
  v.ciphertext.forEach((c, i) => assert.equal(sigmaFor(v.signature, c), v.sigma[i]));
});

test('the test sealer makes envelopes that tlock-js opens, with the sigma it says', async () => {
  for (let i = 0; i < 4; i++) {
    const message = randomBytes(32);
    const { ciphertext, sigma } = await seal(v.drandRound, message);
    assert.deepEqual(await decrypt32(v.signature, getBytes(ciphertext)), Uint8Array.from(message));
    assert.equal(sigmaFor(v.signature, ciphertext), sigma);
  }
});

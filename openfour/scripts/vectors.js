// Writes test/vectors.json: envelopes made by tlock-js for a past drand round, and their sigma.
import { writeFileSync, readFileSync } from 'node:fs';
import { hexlify, randomBytes } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { encrypt32 } from '../../engine/lib-js/drand.js';
import { sigmaFor } from './open.js';

const { signature, context } = JSON.parse(readFileSync(new URL('../../engine/test/vectors/drand.json', import.meta.url)));
const cases = { ciphertext: [], sigma: [], message: [] };
for (let i = 0; i < 16; i++) {
  const message = randomBytes(32);
  const ciphertext = hexlify(await encrypt32(context.drandRound, message));
  cases.ciphertext.push(ciphertext);
  cases.sigma.push(sigmaFor(signature, ciphertext));
  cases.message.push(hexlify(message));
}
writeFileSync(new URL('../test/vectors.json', import.meta.url), JSON.stringify({ drandRound: context.drandRound, signature, ...cases }, null, 1) + '\n');

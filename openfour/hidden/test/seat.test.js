import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { poseidon2 } from 'poseidon-lite/poseidon2';
import { seat, tree, ballot, prove, nullifierOf, DEPTH } from '../lib/seat.js';
import { read, context } from '../lib/seal.js';

const path = (name) => new URL(`../lib/semaphore/12.${name}`, import.meta.url).pathname;
const files = { wasm: path('wasm'), zkey: path('zkey') };
const { real } = JSON.parse(readFileSync(new URL('./seal.json', import.meta.url)));
const where = { chainId: 97, vault: '0xf05e', n: 3 };
const seats = Array.from({ length: 6 }, () => seat());
const commitments = seats.map((s) => s.commitment);
after(() => setTimeout(() => process.exit(), 50)); // snarkjs keeps its workers

test('a seat comes back from its secret', () => {
  assert.equal(seat(seats[0].secret).commitment, commitments[0]);
  assert.equal(new Set(commitments).size, 6);
});

test('every way leads to the root, over empty places too', () => {
  const list = [5n, 0n, 7n, 9n, 0n];
  const t = tree(list);
  for (const [i, leaf] of [...list, 0n].entries()) {
    let v = leaf;
    t.siblings(i).forEach((s, d) => (v = (i >> d) & 1 ? poseidon2([s, v]) : poseidon2([v, s])));
    assert.equal(v, t.root);
  }
  assert.equal(t.siblings(0).length, DEPTH);
});

test('a ballot says what was chosen, and its number depends on seat and round only', async () => {
  const make = (mine, option, w = where) =>
    ballot({ mine, option, commitments, drandRound: real.round, where: w, files });
  const [a, b, c, d] = [await make(seats[2], 3), await make(seats[2], 1), await make(seats[3], 3), await make(seats[2], 3, { ...where, n: 4 })];
  const says = (x, w = where) => read(x, real.signature.map(BigInt), context({ ...w, nullifier: x.nullifier }));
  assert.deepEqual([says(a), says(b), says(c), says(d, { ...where, n: 4 })], [3, 1, 3, 3]);
  assert.equal(a.nullifier, b.nullifier);
  assert.equal(a.nullifier, nullifierOf(seats[2], where));
  assert.equal(new Set([a, c, d].map((x) => x.nullifier)).size, 3);
});

test('without a seat there is no proof', async () => {
  const stranger = seat();
  await assert.rejects(ballot({ mine: stranger, option: 1, commitments, drandRound: real.round, where, files }), /no such seat/);
  await assert.rejects(prove({ mine: stranger, index: 2, commitments, signal: 1n, where, files }), /wrong root/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firstLie, steal, tally, winner } from '../demo/judge.js';
import { ballotId, context, isBeacon, read } from '../lib/seal.js';

const round = JSON.parse(readFileSync(new URL('../demo/round-3.json', import.meta.url)));
const signature = round.signature.map(BigInt);
const truth = round.ballots.map((b) => read({ u: b.slice(0, 4).map(BigInt), c: b[4] }, signature, context({ chainId: 97, vault: round.vault, n: round.n, nullifier: b[5] })));

test('the recorded round opens with its drand key, and says what the chain counted', () => {
  assert.ok(isBeacon(round.drandRound, signature));
  assert.deepEqual(tally(truth), [4, 9, 6, 13]);
  assert.equal(new Set(round.ballots.map((b) => ballotId({ u: b.slice(0, 4), c: b[4], nullifier: b[5] }))).size, 32);
  assert.equal(winner(tally(truth), signature), 3);
});

test('every single changed ballot is found', () => {
  assert.equal(firstLie(truth, truth), -1);
  for (let i = 0; i < truth.length; i++) for (const d of [1, 2, 3]) {
    const claimed = [...truth];
    claimed[i] = (claimed[i] + d) % 4;
    assert.equal(firstLie(claimed, truth), i);
  }
});

test('stealing the pot changes as little as possible, and is found', () => {
  for (const option of [0, 1, 2, 3]) {
    const claimed = steal(truth, option), changed = claimed.filter((o, i) => o !== truth[i]).length;
    assert.equal(winner(tally(claimed), signature), option);
    assert.equal(changed, [6, 3, 4, 0][option]);
    assert.equal(firstLie(claimed, truth) >= 0, option !== 3);
  }
});

test('a tie goes to one of the tied', () => {
  assert.ok([1, 3].includes(winner([4, 11, 6, 11], signature)));
  const seen = new Set(Array.from({ length: 40 }, (_, i) => winner([8, 8, 8, 8], [BigInt(i), 1n])));
  assert.equal(seen.size, 4);
});

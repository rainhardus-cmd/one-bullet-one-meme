// What the live page sends to others. The whole page, with robot and wallet, runs in our own test of the robot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Interface, id } from 'ethers';
import { packBallot, unpackBallot, voteData } from '../demo/common.js';

test('a ballot for your own wallet is the call that the contract knows', () => {
  const abi = JSON.parse(readFileSync(new URL('../out/SlowFuse.sol/SlowFuse.json', import.meta.url))).abi;
  const ballot = { u: [1n, 2n, 3n, 4n], c: 3, nullifier: 5n, proof: { a: [6n, 7n], b: [[8n, 9n], [10n, 11n]], c: [12n, 13n] } };
  const { a, b, c } = ballot.proof;
  assert.equal(voteData(14, ballot), new Interface(abi).encodeFunctionData('vote', [14, ballot.u, ballot.c, ballot.nullifier, [a, b, c]]));
});

test('a sealed ballot survives the way through a link, and a broken link is noticed', () => {
  const big = (1n << 256n) - 1n, ballot = { u: [1n, big, 3n, 250n << 240n], c: 3, nullifier: 5n, proof: { a: [6n, 7n], b: [[8n, 9n], [10n, big - 1n]], c: [12n, 13n] } };
  const text = packBallot(14, ballot), { a, b, c } = ballot.proof;
  assert.match(text, /^[\w-]+$/);
  assert.deepEqual(unpackBallot(text), { n: 14, u: ballot.u, c: 3, nullifier: 5n, proof: [...a, ...b.flat(), ...c] });
  assert.throws(() => unpackBallot(text.slice(0, -4)));
  assert.throws(() => unpackBallot(''));
  assert.throws(() => unpackBallot(packBallot(14, { ...ballot, c: 4 })));
});

test('the page asks nobody about one certain ballot: that would tell whose it is', () => {
  const question = id('voted(uint256,uint256)').slice(2, 10);
  for (const file of ['demo/common.js', 'demo/live.js', '../../vote/live.js']) {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(!code.includes('voted(uint256') && !code.includes(question), file);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, exposure, knowledge } from '../demo/crowd.js';

const EVEN = [0.25, 0.25, 0.25, 0.25], LOUD = [0.1, 0.7, 0.1, 0.1];

test('a spy who holds all other seats knows everything, and equal ballots hide nobody', () => {
  assert.deepEqual(knowledge([0, 1, 0, 0], 1), [0, 1, 0, 0, 0]);
  assert.deepEqual(knowledge([0, 3, 0, 0], 3), [0, 1, 0, 0, 0]);
  assert.deepEqual(knowledge([1, 2, 0, 0], 4), [0.25, 0.5, 0, 0, 0.25]);
  assert.throws(() => knowledge([2, 0, 0, 0], 1));
});

test('the exact figures: alone, in pairs, and in a crowd', () => {
  assert.deepEqual(exposure(1, EVEN), { guess: 1, certain: 1 });
  const two = exposure(2, EVEN);
  assert.ok(Math.abs(two.certain - 0.25) < 1e-12 && Math.abs(two.guess - 0.625) < 1e-12);
  for (const n of [3, 8, 16]) assert.ok(Math.abs(exposure(n, EVEN).certain - 4 ** (1 - n)) < 1e-12);
  // a crowd leaves the spy with what the public result says anyway, and never with less
  let last = 1;
  for (const n of [2, 4, 8, 16, 32, 64]) { const { guess } = exposure(n, LOUD); assert.ok(guess < last && guess >= 0.7); last = guess; }
});

test('the exact figures agree with played rounds: Ava sits among the others, and the spy names the most likely ballot', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const [n, likes] of [[3, EVEN], [8, LOUD]]) {
    let right = 0;
    const rounds = 40_000;
    for (let i = 0; i < rounds; i++) {
      const votes = Array.from({ length: n }, () => draw(likes, random)), counts = likes.map((_, k) => votes.filter((v) => v === k).length);
      const chances = knowledge(counts, n);
      if (votes[0] === chances.indexOf(Math.max(...chances))) right++; // Ava is seat 0; the spy does not know which seat is hers
    }
    assert.ok(Math.abs(right / rounds - exposure(n, likes).guess) < 0.01);
  }
});

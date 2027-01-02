import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crowd, sentence } from '../scripts/seats.js';

test('the seats of the largest wallets do not hide you', () => {
  const { seats, wallets, largest, without } = crowd(['a', 'b', 'b', 'c', 'b', 'c']);
  assert.deepEqual([seats, wallets, largest[0]], [6, 3, { owner: 'b', seats: 3 }]);
  assert.deepEqual([without(0), without(1), without(2), without(3)], [6, 3, 1, 0]);
  assert.match(sentence(0), /nobody is left/);
  assert.match(sentence(2), /one of 3, .* 56%/);
  assert.match(sentence(15), /one of 16, .* 38%/);
  assert.match(sentence(3999), /one of 4000/); // and it does not take for ever
});

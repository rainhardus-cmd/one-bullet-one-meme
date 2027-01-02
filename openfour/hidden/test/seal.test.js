import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVMNET, context, isBeacon, parseSignature, read, roundAt, roundTime, seal } from '../lib/seal.js';

const { real } = JSON.parse(readFileSync(new URL('./seal.json', import.meta.url)));
const signature = real.signature.map(BigInt);
const ctx = (nullifier, over = {}) => context({ chainId: 97, vault: 0xf05e, n: 1, nullifier, ...over });

test('drand’s real signature is accepted and others are refused', () => {
  assert.equal(isBeacon(real.round, signature), true);
  assert.equal(isBeacon(real.round + 1, signature), false);
  assert.equal(isBeacon(real.round, [1n, 2n]), false);
  assert.equal(isBeacon(real.round, [0n, 0n]), false);
  assert.equal(isBeacon(real.round, [signature[0] + 1n, signature[1]]), false);
  assert.throws(() => parseSignature('0x1234'));
});

test('a sealed choice comes back with the public signature alone', () => {
  for (let i = 0; i < 24; i++) assert.equal(read(seal(i % 4, real.round, ctx(i + 1)), signature, ctx(i + 1)), i % 4);
});

test('the same choice looks different every time', () => {
  const a = seal(2, real.round, ctx(1));
  const b = seal(2, real.round, ctx(1));
  assert.notDeepEqual(a.u, b.u);
});

test('for another seat, vault, round or chain a ballot is unrelated', () => {
  const ballots = Array.from({ length: 40 }, () => seal(3, real.round, ctx(1)));
  for (const other of [ctx(2), ctx(1, { vault: 1 }), ctx(1, { n: 2 }), ctx(1, { chainId: 56 })]) {
    const same = ballots.filter((b) => read(b, signature, other) === 3).length;
    assert.ok(same > 0 && same < 30, `${same} of 40`); // 10 expected
  }
});

test('a wrong option or number is refused', () => {
  assert.throws(() => seal(4, real.round, ctx(1)));
  assert.throws(() => seal(-1, real.round, ctx(1)));
  assert.throws(() => read({ ...seal(1, real.round, ctx(1)), c: 4 }, signature, ctx(1)));
});

test('round times', () => {
  for (let t = 1_800_000_000; t < 1_800_000_009; t++) {
    const r = roundAt(BigInt(t));
    assert.ok(roundTime(r) >= t && roundTime(r - 1) < t);
  }
  assert.equal(roundTime(1), EVMNET.genesis);
});

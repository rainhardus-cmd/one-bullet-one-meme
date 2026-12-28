// No network needed: recorded quicknet signatures and envelopes (test/vectors/drand.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getBytes, hexlify } from 'ethers';
import { decrypt32, duel, encrypt32, openEnvelope, pick, plaintext, roundAtOrAfter, roundTime, verifyBeacon, vote, voterTree } from '../../lib-js/index.js';

const load = name => JSON.parse(readFileSync(new URL(`../vectors/${name}.json`, import.meta.url), 'utf8'));
const v = load('drand');
const open = (context, c, signature = v.signature) => openEnvelope(context, 6, c, signature);

test('recorded signatures verify only for their own round', () => {
  assert.ok(verifyBeacon(v.context.drandRound, v.signature));
  assert.ok(!verifyBeacon(v.context.drandRound, v.otherSignature));
  assert.ok(!verifyBeacon(v.context.drandRound + 1, v.signature));
  assert.ok(!verifyBeacon(v.context.drandRound, '00'.repeat(48)));
});

test('real envelopes open with the right signature', async () => {
  for (const c of v.cases) assert.deepEqual(await open(v.context, c), { option: c.option });
});

test('the wrong signature opens nothing', async () => {
  assert.deepEqual(await open(v.context, v.cases[0], v.otherSignature), { spoiled: 'cannot decrypt' });
});

test('a changed ciphertext is spoiled, never a different choice', async () => {
  const c = v.cases[0];
  for (const at of [0, 50, 95, 96, 120, 128, 159]) {
    const bytes = getBytes(c.ciphertext);
    bytes[at] ^= 1;
    assert.deepEqual(await open(v.context, { ...c, ciphertext: hexlify(bytes) }), { spoiled: 'cannot decrypt' }, `byte ${at}`);
  }
  assert.deepEqual(await open(v.context, { ...c, ciphertext: hexlify(new Uint8Array(160)) }), { spoiled: 'cannot decrypt' });
});

test('a copy under another voter, side, round, match, contract or chain is spoiled', async () => {
  const c = v.cases[0];
  const spoiled = { spoiled: 'sealed for another voter or round' };
  assert.deepEqual(await open(v.context, { ...c, voter: v.cases[1].voter }), spoiled);
  assert.deepEqual(await open(v.context, { ...c, side: 1 }), spoiled);
  for (const key of ['chainId', 'matchId', 'roundId', 'index', 'drandRound']) {
    assert.deepEqual(await open({ ...v.context, [key]: v.context[key] + 1 }, c), spoiled, key);
  }
  assert.deepEqual(await open({ ...v.context, engine: c.voter }, c), spoiled);
});

test('an option that does not exist is spoiled', async () => {
  const { voter, side } = v.cases[0];
  const ciphertext = hexlify(await encrypt32(v.context.drandRound, plaintext(v.context, side, voter, 9)));
  assert.deepEqual(await open(v.context, { voter, side, ciphertext }), { spoiled: 'no such option' });
});

test('two seals of one choice look different', async () => {
  const message = new Uint8Array(32);
  const [a, b] = [await encrypt32(v.context.drandRound, message), await encrypt32(v.context.drandRound, message)];
  assert.notDeepEqual(a, b);
  assert.deepEqual(await decrypt32(v.signature, a), message);
});

test('round times', () => {
  for (const t of [1_800_000_000, 1_800_000_001, 1_800_000_002]) {
    assert.ok(roundTime(roundAtOrAfter(t)) >= t && roundTime(roundAtOrAfter(t) - 1) < t);
  }
});

test('duel rules equal the demo game on 400 recorded cases', () => {
  const d = load('duel');
  assert.equal(d.seed.length, 400);
  d.seed.forEach((seed, i) => {
    const r = duel.resolve(seed, d.index[i], d.tally[i], d.state[i]);
    assert.ok(r.detail, `case ${i} was not played`);
    assert.equal(r.result, d.result[i], `case ${i}`);
    assert.equal(r.state, d.newState[i], `case ${i}`);
  });
});

test('vote rules equal the recorded cases', () => {
  const d = load('vote');
  assert.equal(d.seed.length, 100);
  d.seed.forEach((seed, i) => assert.equal(vote.resolve(seed, d.index[i], d.tally[i]).result, d.result[i]));
});

test('tagged picks have no visible bias', () => {
  const counts = Array(6).fill(0);
  for (let i = 0; i < 6000; i++) counts[pick('ab'.repeat(32), i, 'spin', 6)]++;
  for (const n of counts) assert.ok(n > 850 && n < 1150, String(counts));
});

test('a pick outside 1 to 2^32 is refused, not looped on', () => {
  for (const n of [0, 2 ** 32 + 1, 1.5]) assert.throws(() => pick('ab'.repeat(32), 1, 'x', n), /2\^32/);
  assert.ok(pick('ab'.repeat(32), 1, 'x', 2 ** 32) < 2 ** 32);
});

test('voter list proofs', () => {
  const list = v.cases.slice(0, 3).map(c => [c.voter, c.side]);
  const tree = voterTree(list);
  assert.equal(tree.proof(...list[0]).length, 2);
  assert.throws(() => tree.proof(v.cases[3].voter, 0), /not on the list/);
});

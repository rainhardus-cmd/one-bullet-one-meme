// Writes test/seal.json: answers from noble-curves and one real drand round, for the contract tests.
import { writeFileSync } from 'node:fs';
import { bn254 } from '@noble/curves/bn254';
import { keccak_256 } from '@noble/hashes/sha3';
import { hashToPoint, pairingWords, seal, context, parseSignature } from '../lib/seal.js';

const hex = (v) => '0x' + v.toString(16).padStart(64, '0');
let counter = 0;
const random = () => {
  const h = keccak_256(new TextEncoder().encode(`slow fuse vectors ${counter++}`));
  return bn254.fields.Fr.create(BigInt('0x' + Buffer.from(h).toString('hex')));
};
const g1 = (k) => { const { x, y } = bn254.G1.ProjectivePoint.BASE.multiply(k).toAffine(); return [x, y]; };
const g2 = (k) => { const { x, y } = bn254.G2.ProjectivePoint.BASE.multiply(k).toAffine(); return [x.c0, x.c1, y.c0, y.c1]; };

const edge = [1n, 2n, 3n, bn254.fields.Fr.ORDER - 1n];
const pairs = [...edge.flatMap((a) => edge.map((b) => [a, b])), ...Array.from({ length: 84 }, () => [random(), random()])];
const rounds = [1, 2, 255, 256, 2 ** 32, ...Array.from({ length: 95 }, (_, i) => 23_000_000 + i * 7919)];

// a point on the curve but outside the group
const { Fp2 } = bn254.fields;
const b2 = Fp2.div(Fp2.create({ c0: 3n, c1: 0n }), Fp2.create({ c0: 9n, c1: 1n }));
let outside;
for (let i = 1n; !outside; ++i) {
  const x = Fp2.create({ c0: i, c1: 0n });
  try {
    const y = Fp2.sqrt(Fp2.add(Fp2.mul(Fp2.sqr(x), x), b2));
    if (!bn254.G2.ProjectivePoint.fromAffine({ x, y }).isTorsionFree()) outside = [x.c0, x.c1, y.c0, y.c1];
  } catch { /* not a square */ }
}

const testKey = random();
const real = {
  round: 23705162,
  signature: parseSignature('0d47cca1fed2a56d5e163df144ba695ec60889c4ac8c2c3505bd215183c7a2981e8ec84b9319b738b5baf862ace388d1fc26731edd607197141609d655ecd5ba'),
};
const voters = Array.from({ length: 12 }, (_, i) => 0x1000n + BigInt(i));
const ballots = voters.map((voter, i) => {
  const ctx = context({ chainId: 97, vault: 0xf05en, n: 7, voter });
  return { ctx, option: i % 4, ...seal(i % 4, real.round, ctx, { secret: random() }) };
});

writeFileSync(new URL('../test/seal.json', import.meta.url), JSON.stringify({
  pairingInputs: pairs.flatMap(([a, b]) => [...g1(a), ...g2(b)]).map(hex),
  pairingOutputs: pairs.flatMap(([a, b]) => pairingWords(g1(a), g2(b))).map(hex),
  rounds, points: rounds.flatMap((r) => { const { x, y } = hashToPoint(r).toAffine(); return [x, y]; }).map(hex),
  outside: outside.map(hex),
  testSecret: hex(testKey), testKey: g2(testKey).map(hex),
  testPoints: Array.from({ length: 8 }, () => g2(random())).flat().map(hex),
  real: {
    round: real.round, signature: real.signature.map(hex),
    ballots: ballots.flatMap((b) => [...b.u, BigInt(b.c), b.ctx, BigInt(b.option)]).map(hex),
  },
}, null, 1) + '\n');

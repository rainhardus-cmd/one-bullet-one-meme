// A seat: the secret behind it, and the proof that a ballot comes from one of the seats without saying which.
import { Identity } from '@semaphore-protocol/identity';
import { poseidon2 } from 'poseidon-lite/poseidon2';
import { groth16 } from 'snarkjs';
import { field, message, scope, context, seal } from './seal.js';

export const DEPTH = 12;
const EMPTY = [0n];
for (let i = 0; i < DEPTH; i++) EMPTY.push(poseidon2([EMPTY[i], EMPTY[i]]));

/** A new secret, or the one saved before. `secret` is 64 hex digits: whoever has it can vote with the seat. */
export function seat(secret = hex(crypto.getRandomValues(new Uint8Array(32)))) {
  const identity = new Identity(secret);
  return { secret, commitment: identity.commitment, scalar: identity.secretScalar };
}
const hex = (bytes) => Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');

/** The tree over SlowFuse.commitments(), and the way from one seat to the root. */
export function tree(commitments) {
  const levels = [commitments.map(BigInt)];
  for (let d = 0; d < DEPTH; d++) {
    const below = levels[d];
    levels.push(Array.from({ length: Math.ceil(below.length / 2) }, (_, i) =>
      poseidon2([below[2 * i], below[2 * i + 1] ?? EMPTY[d]])));
  }
  const at = (d, i) => levels[d][i] ?? EMPTY[d];
  return {
    root: at(DEPTH, 0),
    siblings: (index) => Array.from({ length: DEPTH }, (_, d) => at(d, (index >> d) ^ 1)),
  };
}

/** The number that stops a second ballot of the same seat in the same round. */
export const nullifierOf = (mine, where) => poseidon2([field(scope(where)), mine.scalar]);

/**
 * Seal a choice and prove that one of the seats made it. Returns what SlowFuse.vote takes; anyone can send it.
 * files = { wasm, zkey }: the Semaphore 4 files for depth 12, as paths, URLs or bytes.
 */
export async function ballot({ mine, option, commitments, drandRound, where, files, key }) {
  const index = commitments.findIndex((c) => BigInt(c) === mine.commitment);
  if (index < 0) throw new Error('no such seat');
  const nullifier = nullifierOf(mine, where);
  const sealed = seal(option, drandRound, context({ ...where, nullifier }), { key });
  return { ...sealed, ...(await prove({ mine, index, commitments, signal: message(sealed), where, files })) };
}

export async function prove({ mine, index, commitments, signal, where, files }) {
  const t = tree(commitments);
  const { proof, publicSignals } = await groth16.fullProve(
    {
      secret: mine.scalar,
      merkleProofLength: DEPTH,
      merkleProofIndex: index,
      merkleProofSiblings: t.siblings(index),
      message: field(signal),
      scope: field(scope(where)),
    },
    files.wasm,
    files.zkey,
  );
  const [root, nullifier] = publicSignals.map(BigInt);
  if (root !== t.root) throw new Error('wrong root');
  const { pi_a: a, pi_b: b, pi_c: c } = proof;
  const n = (list) => list.slice(0, 2).map(BigInt);
  return { nullifier, root, proof: { a: n(a), b: [n([b[0][1], b[0][0]]), n([b[1][1], b[1][0]])], c: n(c) } };
}

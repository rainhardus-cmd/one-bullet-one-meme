import { bn254 } from '@noble/curves/bn254';
import { keccak_256 } from '@noble/hashes/sha3';

// Turns any text into a ballot that nobody prepared, not even the one who typed it.
const { Fp, Fp2 } = bn254.fields, G2 = bn254.G2.ProjectivePoint, B = Fp2.div({ c0: 3n, c1: 0n }, { c0: 9n, c1: 1n });
const COFACTOR = 2n * Fp.ORDER - bn254.fields.Fr.ORDER; // the curve over Fp2 has COFACTOR * r points, and ballots use the r of them
const number = (...parts) => BigInt(`0x${Array.from(keccak_256(new TextEncoder().encode(parts.join('|'))), (v) => v.toString(16).padStart(2, '0')).join('')}`);

/** Four numbers out of the text, as they come: almost never a point of the curve. */
export const noise = (text) => [0, 1, 2, 3].map((i) => number('noise', i, text) % Fp.ORDER);

/** A real point that belongs to the text. Its secret (the r in r*G2) is known to nobody. */
export function point(text) {
  for (let i = 0; ; i++) {
    const x = { c0: number('x0', i, text) % Fp.ORDER, c1: number('x1', i, text) % Fp.ORDER };
    let y;
    try { y = Fp2.sqrt(Fp2.add(Fp2.mul(Fp2.sqr(x), x), B)); } catch { continue; } // no point there: the next one
    let sum = G2.ZERO, step = G2.fromAffine({ x, y });
    for (let n = COFACTOR; n; n >>= 1n, step = step.double()) if (n & 1n) sum = sum.add(step);
    if (sum.equals(G2.ZERO)) continue;
    const a = sum.toAffine();
    return [a.x.c0, a.x.c1, a.y.c0, a.y.c1];
  }
}
/** The number beside the point, and a seat number that no seat has. */
export const rest = (text) => ({ c: Number(number('c', text) & 3n), nullifier: number('seat', text) });

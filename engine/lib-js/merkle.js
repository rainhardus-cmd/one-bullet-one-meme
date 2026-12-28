// Voter list: a Merkle tree of (voter, side), matching SealDrawEngine._listed.
import { AbiCoder, concat, keccak256 } from 'ethers';

const coder = AbiCoder.defaultAbiCoder();
export const leaf = (voter, side) => keccak256(concat([keccak256(coder.encode(['address', 'uint8'], [voter, side]))]));
const pair = (a, b) => keccak256(concat(BigInt(a) < BigInt(b) ? [a, b] : [b, a]));

/** entries: [[voter, side]] -> { root, proof(voter, side) } */
export function voterTree(entries) {
  if (!entries.length) throw new Error('empty voter list');
  const levels = [entries.map(([voter, side]) => leaf(voter, side))];
  while (levels.at(-1).length > 1) {
    const row = levels.at(-1);
    const next = [];
    for (let i = 0; i < row.length; i += 2) next.push(i + 1 < row.length ? pair(row[i], row[i + 1]) : row[i]);
    levels.push(next);
  }
  return {
    root: levels.at(-1)[0],
    proof(voter, side) {
      let at = levels[0].indexOf(leaf(voter, side));
      if (at < 0) throw new Error('not on the list');
      const path = [];
      for (let l = 0; l < levels.length - 1; l++, at >>= 1) {
        const other = levels[l][at ^ 1];
        if (other !== undefined) path.push(other);
      }
      return path;
    },
  };
}

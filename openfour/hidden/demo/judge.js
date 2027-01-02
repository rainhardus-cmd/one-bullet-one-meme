import { keccak_256 } from '@noble/hashes/sha3';

// What a watcher does with a claimed count, and what the vault makes of it, without any page around it.

/** The first ballot that the claim gives wrongly, or -1. */
export const firstLie = (claimed, truth) => truth.findIndex((option, i) => claimed[i] !== option);
export const tally = (options) => options.reduce((t, o) => (t[o]++, t), [0, 0, 0, 0]);
/** As _winner in SlowFuse.sol: the most ballots win, and drand's signature decides a tie. */
export function winner(counts, signature) {
  const most = Math.max(...counts), top = [0, 1, 2, 3].filter((o) => counts[o] === most);
  const bytes = Uint8Array.from(signature.map((v) => BigInt(v).toString(16).padStart(64, '0')).join('').match(/../g), (h) => parseInt(h, 16));
  const hash = BigInt(`0x${Array.from(keccak_256(bytes), (v) => v.toString(16).padStart(2, '0')).join('')}`);
  return top[Number(hash % BigInt(top.length))];
}
/** The fewest changes that give `option` more ballots than each other one. */
export function steal(claimed, option) {
  const next = [...claimed];
  for (;;) {
    const counts = tally(next), others = counts.map((c, i) => (i === option ? -1 : c)), most = Math.max(...others);
    if (counts[option] > most) return next;
    next[next.indexOf(others.indexOf(most))] = option;
  }
}

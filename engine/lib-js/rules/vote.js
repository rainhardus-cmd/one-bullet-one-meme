// Sealed fan vote with a drawn winner among tied options, the same as src/rules/VoteRules.sol.
import { AbiCoder } from 'ethers';
import { pick } from '../uniform.js';

export const kind = 'fan-vote.v1';
export const NONE = 255;
export const fits = m => m.sides === 1 && m.options >= 2 && m.options <= 32 && m.rounds <= 32;

export function resolve(seed, index, tally) {
  const best = Math.max(...tally);
  const tied = best ? tally.flatMap((count, i) => (count === best ? [i] : [])) : [];
  const winner = tied.length ? tied[pick(seed.slice(2).toLowerCase(), index, 'vote|tie', tied.length)] : NONE;
  const mask = tied.reduce((m, i) => m | (1n << BigInt(i)), 0n);
  return {
    state: '0x',
    result: AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256'], [winner, mask]),
    detail: { winner, tied },
  };
}

export const judge = () => null;

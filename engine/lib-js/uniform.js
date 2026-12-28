// Unbiased whole numbers from a seed and a tag. Same steps as src/rules/Uniform.sol.
import { sha256, toUtf8Bytes } from 'ethers';

const hash = text => sha256(toUtf8Bytes(text)).slice(2);

export function pick(seedHex, round, what, n) {
  if (!(Number.isInteger(n) && n >= 1 && n <= 4294967296)) throw new Error('n must be from 1 to 2^32');
  const limit = Math.floor(4294967296 / n) * n;
  for (let h = hash(`${seedHex}|${round}|${what}`); ; h = hash(h)) {
    for (let i = 0; i < 8; i++) {
      const word = parseInt(h.slice(i * 8, i * 8 + 8), 16);
      if (word < limit) return word % n;
    }
  }
}

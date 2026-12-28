// Records real quicknet signatures and real envelopes, so tests run without the network.
import { writeFileSync } from 'node:fs';
import { Wallet, hexlify, keccak256, toUtf8Bytes } from 'ethers';
import { fetchBeacon, plaintext, encrypt32 } from '../lib-js/index.js';

const round = 10_000_000; // long published
const context = { chainId: 31337, engine: '0x000000000000000000000000000000000000bEEF', matchId: 1, roundId: 1, index: 1, drandRound: round };
const cases = [];
for (let i = 0; i < 4; i++) {
  const voter = new Wallet(keccak256(toUtf8Bytes(`test-voter-${i}`))).address; // throwaway, public on purpose
  const side = i % 2;
  cases.push({ voter, side, option: i, ciphertext: hexlify(await encrypt32(round, plaintext(context, side, voter, i))) });
}
const data = { source: 'drand quicknet', context, signature: await fetchBeacon(round), otherSignature: await fetchBeacon(round + 1), cases };
writeFileSync(new URL('../test/vectors/drand.json', import.meta.url), JSON.stringify(data, null, 1));
console.log('wrote drand vectors');

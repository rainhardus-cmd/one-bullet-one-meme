#!/usr/bin/env node
// Before you vote: who holds the seats, and how well would they hide you? It only reads. Anybody can run it.
//   npm ci && npm run seats -- <vault>          RPC=<node>   BNB testnet unless you say otherwise
// A wallet is not a person. One person can have many wallets, and then you are hidden worse than it says here. One wallet can also
// pay for the seats of others, as our robot does on testnet, and then you are hidden better from it.
import { Contract, JsonRpcProvider, ZeroAddress, getAddress } from 'ethers';
import { pathToFileURL } from 'node:url';
import { exposure } from '../../demo/crowd.js';

const EVEN = [0.25, 0.25, 0.25, 0.25], EXACT = 100; // above that a spy learns hardly more than the result says anyway

/** owners: one address for each seat in use. What is left of the crowd when the largest wallets work together against you. */
export function crowd(owners) {
  const held = new Map();
  for (const owner of owners) held.set(owner, (held.get(owner) ?? 0) + 1);
  const largest = [...held].map(([owner, seats]) => ({ owner, seats })).sort((a, b) => b.seats - a.seats);
  const without = (wallets) => owners.length - largest.slice(0, wallets).reduce((sum, { seats }) => sum + seats, 0);
  return { seats: owners.length, wallets: largest.length, largest, without };
}

const percent = (honest) => `${Math.round(exposure(Math.min(honest, EXACT), EVEN).guess * 100)}%`;
/** What a spy who is not in `others` seats can say about you, in words. You are one seat more. */
export const sentence = (others) => (others <= 0 ? 'nobody is left to hide you: your ballot would be known'
  : `you would be one of ${others + 1}, and a good guess about you right in ${percent(others + 1)} of rounds`);

async function main() {
  const [vault, more] = process.argv.slice(2);
  if (!vault || more) throw new Error('say which vault: npm run seats -- 0x…');
  const provider = new JsonRpcProvider(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com', undefined, { batchMaxCount: 20 });
  const contract = new Contract(getAddress(vault), ['function seatCount() view returns (uint256)', 'function seats() view returns (uint16)',
    'function seatsInUse() view returns (uint256)', 'function seatAt(uint256) view returns (address owner, uint256 commitment)'], provider);
  const block = await provider.getBlockNumber(), at = { blockTag: block };
  const [places, inUse, whole] = (await Promise.all([contract.seatCount(at), contract.seatsInUse(at), contract.seats(at)])).map(Number);
  const owners = [];
  for (let i = 0; i < places; i += 100) owners.push(...(await Promise.all(Array.from({ length: Math.min(100, places - i) }, (_, k) => contract.seatAt(i + k, at)))).map(({ owner }) => owner));
  provider.destroy();
  const { seats, wallets, largest, without } = crowd(owners.filter((owner) => owner !== ZeroAddress));
  if (seats !== inUse) throw new Error('the node gave an incomplete list');
  console.log(`${seats} seats in use, taken by ${wallets} wallet${wallets === 1 ? '' : 's'}. One seat is ${+(100 / whole).toFixed(3)}% of the supply.`);
  for (const { owner, seats: n } of largest.slice(0, 5)) console.log(`  ${owner}  ${n}`);
  if (seats < 16) console.log('The vault takes no ballots below 16 seats.');
  console.log('If you take one more seat, and everybody votes, and the four choices are equally popular (a blind guess is right in 25%):');
  console.log(`  if all the others are honest, ${sentence(seats)}`);
  for (const n of [1, 3]) if (wallets >= n) console.log(`  if the largest ${n === 1 ? 'wallet is a spy' : `${n} wallets are one spy`}, ${sentence(without(n))}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch((error) => { console.error(error.shortMessage ?? error.message); process.exit(1); });

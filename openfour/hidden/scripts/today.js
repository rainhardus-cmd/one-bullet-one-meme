// The whole life of a four.meme token with this vault on today's BNB Chain, once for each of the four results.
//   npm ci && npm run verify:today      (about half a minute; needs no wallet, no foundry and no key)
// A public node plays the transactions on the chain's own state and throws them away: nothing is sent. See lib/today.js for what is ours in it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Today } from '../lib/today.js';

const file = (path) => new URL(path, import.meta.url);
const code = JSON.parse(readFileSync(file('../lib/template.json')));
const files = { wasm: file('../lib/semaphore/12.wasm').pathname, zkey: file('../lib/semaphore/12.zkey').pathname };
const bnb = (wei) => (Number(wei) / 1e18).toFixed(3);
const NAMES = ['keep', 'buy and burn', 'holders', 'community'];
for (const [option, name] of NAMES.entries()) {
  const today = new Today(code), r = await today.run([option, 0, 1, 2, 3, 0, 1, 2, 3], { files });
  assert.deepEqual([r.option, r.ballots, r.twice, r.early, r.third], [option, 9, 'voted', 'wrong signature', 'too many seats']);
  const rest = option ? r.amount : r.potLeft;
  assert.equal(r.creator, (r.creator + rest) / 4n); // a quarter, after the vote
  assert.equal(r.done, option !== 0);
  assert.equal(r.potLeft === 0n, option !== 0);
  assert.equal(r.burned > 0n, option === 1);
  assert.deepEqual([r.holders, r.community], [option === 2 ? r.amount : 0n, option === 3 ? r.amount : 0n]);
  console.log(`ok BNB Chain block ${today.base.number}: OpenFour makes the token, trades pay the royalty, 9 sealed ballots, a lie caught for ${r.caught.toLocaleString('en')} gas, result "${name}"${option ? `, ${bnb(r.amount)} BNB` : ', the pot stays'}, and ${bnb(r.creator)} BNB to the creator`);
}
console.log('4 of 4. Nothing was sent.');
process.exit(0);

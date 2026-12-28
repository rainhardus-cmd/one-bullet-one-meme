// Writes test/vectors/duel.json from the demo game's own rules, and vote.json from lib-js.
// usage: node scripts/make-vectors.js path/to/one-bullet-one-meme/index.html
import { readFileSync, writeFileSync } from 'node:fs';
import { AbiCoder, keccak256, toUtf8Bytes } from 'ethers';
import * as vote from '../lib-js/rules/vote.js';

const html = readFileSync(process.argv[2], 'utf8');
const source = html.match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const game = new Function(`${source}\nreturn BoomLogic;`)();
const coder = AbiCoder.defaultAbiCoder();

// deterministic, so the file only changes when the rules do
let counter = 0;
const word = () => keccak256(toUtf8Bytes(`vector-${counter++}`));
const below = n => Number(BigInt(word()) % BigInt(n));

const out = { seed: [], index: [], tally: [], state: [], newState: [], result: [] };
for (let i = 0; i < 400; i++) {
  const seed = word();
  const index = 1 + below(3);
  // small posses, empty posses, ties and crowds
  const tally = [];
  for (let side = 0; side < 2; side++) {
    const size = [0, 1, 2, 5, 40, 500][below(6)];
    const counts = [0, 0, 0, 0, 0, 0];
    for (let v = 0; v < size; v++) counts[below(below(4) ? 6 : 2)]++;
    tally.push(...counts);
  }
  const hp = i % 3 ? { left: 1 + below(100), right: 1 + below(100) } : { left: 100, right: 100 };
  const entries = [];
  tally.forEach((count, at) => {
    for (let v = 0; v < count; v++) entries.push({ camp: at < 6 ? 'left' : 'right', chamber: (at % 6) + 1 });
  });
  const r = game.resolveRound({ drawNumber: seed.slice(2), round: index, hp, entries });
  const both = f => [f(r.bullet.left), f(r.bullet.right)];
  out.seed.push(seed);
  out.index.push(index);
  out.tally.push(tally);
  out.state.push(coder.encode(['uint256', 'uint256'], [hp.left, hp.right]));
  out.newState.push(coder.encode(['uint256', 'uint256'], [r.hp.left, r.hp.right]));
  out.result.push(coder.encode(
    ['uint256', 'uint256[2]', 'bool[2]', 'uint256[2]', 'uint256[2]', 'uint256[2]'],
    [r.start, both(b => b.chamber ?? 0), both(b => b.act === 'dodge'), both(b => b.tier), both(b => b.power), [r.hp.left, r.hp.right]],
  ));
}
writeFileSync(new URL('../test/vectors/duel.json', import.meta.url), JSON.stringify(out));

const votes = { seed: [], index: [], tally: [], result: [] };
for (let i = 0; i < 100; i++) {
  const seed = word();
  const index = 1 + below(32);
  const tally = [0, 0, 0, 0].map(() => (i % 10 === 0 ? 0 : below(3)));
  votes.seed.push(seed);
  votes.index.push(index);
  votes.tally.push(tally);
  votes.result.push(vote.resolve(seed, index, tally).result);
}
writeFileSync(new URL('../test/vectors/vote.json', import.meta.url), JSON.stringify(votes));
console.log('wrote 400 duel vectors and 100 vote vectors');

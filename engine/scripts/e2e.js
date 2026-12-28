// Two posses, three rounds, real drand envelopes, a local chain, a MOCK random number.
// The chain clock starts two hours in the past, so the drand rounds the envelopes are sealed to are
// already published and the whole run takes seconds. test/js/live.test.js covers the real waiting.
// Set GAME_HTML=path/to/index.html to compare with the demo game's own code as well.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Contract, Wallet, ZeroHash, hexlify, keccak256, toUtf8Bytes, parseEther } from 'ethers';
import { ENGINE_ABI, drawRound, fetchBeacon, publishable, roundAtOrAfter, roundTime, sealEnvelope, submitBatches, verify, voterTree } from '../lib-js/index.js';
import { startChain, deploy } from './local.js';

const log = console.log;
console.log = (...a) => { if (!String(a[0]).startsWith('beacon received')) log(...a); };

const GWEI = 1_000_000_000n;
const beaconCache = new Map();
const beacons = async round => {
  if (!beaconCache.has(round)) beaconCache.set(round, await fetchBeacon(round));
  return beaconCache.get(round);
};

const start = Math.floor(Date.now() / 1000) - 7200;
const chain = await startChain(start);
const operator = await chain.signer(0);
const wrapper = await deploy(operator, 'MockVRFWrapper');
const engine = await deploy(operator, 'SealDrawEngine', [await wrapper.getAddress()]);
const rules = await deploy(operator, 'DuelRules');
const engineAddress = await engine.getAddress();
const c = new Contract(engineAddress, ENGINE_ABI, operator);

// throwaway keys, derived from public text: never use such keys outside a local chain
const posse = (side, size) => Array.from({ length: size }, (_, i) => ({ side, key: new Wallet(keccak256(toUtf8Bytes(`e2e-${side}-${i}`))) }));
const voters = [...posse(0, 5), ...posse(1, 7)];
const tree = voterTree(voters.map(v => [v.key.address, v.side]));
const picks = [ // chamber 0..5 per voter and round: left five, then right seven
  [2, 2, 2, 4, 0, 5, 5, 5, 1, 1, 3, 0],
  [0, 0, 1, 1, 3, 2, 2, 2, 2, 4, 4, 5],
  [5, 5, 5, 5, 5, 0, 1, 2, 3, 4, 5, 0],
];

const t0 = await chain.now();
const schedule = picks.map((_, i) => {
  const closeAt = t0 + 600 * (i + 1);
  return { openAt: t0 + 600 * i, closeAt, drandRound: roundAtOrAfter(closeAt + 300) };
});
await (await c.openMatch(await rules.getAddress(), tree.root, 3n * GWEI, schedule, { value: parseEther('0.01') })).wait();

for (let i = 0; i < 3; i++) {
  const roundId = i + 1;
  if (await chain.now() < schedule[i].openAt) await chain.warpTo(schedule[i].openAt);
  const context = { chainId: 31337, engine: engineAddress, matchId: 1, roundId, index: i + 1, drandRound: schedule[i].drandRound };
  const envelopes = [];
  for (const [n, v] of voters.entries()) {
    envelopes.push(await sealEnvelope({ context, signer: v.key, side: v.side, option: picks[i][n], proof: tree.proof(v.key.address, v.side) }));
  }
  if (i === 1) {
    // a follower of the right posse copies a left envelope and signs it as his own: it opens as spoiled
    const thief = voters.at(-1);
    const signature = await thief.key.signTypedData(
      { name: 'SealDrawEngine', version: '1', chainId: 31337, verifyingContract: engineAddress },
      { Envelope: [{ name: 'roundId', type: 'uint256' }, { name: 'side', type: 'uint8' }, { name: 'ciphertextHash', type: 'bytes32' }] },
      { roundId, side: thief.side, ciphertextHash: keccak256(envelopes[0].ciphertext) });
    envelopes[envelopes.length - 1] = { ...envelopes.at(-1), ciphertext: envelopes[0].ciphertext, signature };
  }
  const receipts = await submitBatches({ signer: operator, engine: engineAddress, roundId, envelopes, batchSize: 8 });
  await chain.warpTo(schedule[i].closeAt);
  const requestId = await wrapper.nextId();
  const drawReceipt = await drawRound({ signer: operator, engine: engineAddress, roundId, gasPrice: GWEI });
  const word = BigInt(keccak256(toUtf8Bytes(`mock-random-${i}`)));
  const fulfil = await (await wrapper.fulfill(requestId, word)).wait();
  assert.equal((await c.getRound(roundId)).state, 3n, 'round must be drawn');
  console.log(`round ${roundId}: ${envelopes.length} envelopes in ${receipts.length} batches (gas ${receipts.map(r => r.gasUsed).join('+')}), draw ${drawReceipt.gasUsed}, fulfil ${fulfil.gasUsed}`);
  assert.ok(roundTime(schedule[i].drandRound) < Date.now() / 1000);
}

// ---- check ----
const check = claim => verify({ provider: chain.provider, chainId: 31337, engine: engineAddress, roundId: 3, claim, beacons, allowLocal: true });
const report = await check();
assert.equal(report.verdict, 'OK', report.reason);
assert.equal(report.rounds[1].envelopes.filter(e => e.spoiled).length, 1);
assert.equal(report.rounds[1].envelopes.at(-1).spoiled, 'sealed for another voter or round');
for (const r of report.rounds) console.log(`  round ${r.index}: tally ${r.tally.join(',')} hp ${JSON.stringify(r.detail?.hp ?? 'already over')}`);
console.log(`check: ${report.verdict}, match ${report.match.winner} ${report.match.hp.left}-${report.match.hp.right}`);

// the same result as the game's rules, from the picks as the voters made them
if (process.env.GAME_HTML) {
  const source = readFileSync(process.env.GAME_HTML, 'utf8').match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
  const game = new Function(`${source}\nreturn BoomLogic;`)();
  // the engine gives every round its own seed, so the game's one-round function is called round by round
  let hp = { left: 100, right: 100 }, over = false;
  for (let i = 0; i < picks.length && !over; i++) {
    const entries = picks[i].flatMap((chamber, n) => (i === 1 && n === voters.length - 1 ? [] // the copied envelope
      : [{ camp: voters[n].side ? 'right' : 'left', chambers: Array(3).fill(chamber + 1) }]));
    const round = game.resolveRound({ drawNumber: report.rounds[i].seed.slice(2), round: i + 1, hp, entries });
    ({ hp, ko: over } = round);
  }
  const match = { hp, ...game.judge(hp, over) };
  assert.deepEqual(report.match.hp, match.hp);
  assert.equal(report.match.winner, match.winner);
  console.log(`game's own logic agrees: ${match.winner} ${match.hp.left}-${match.hp.right}`);
} else console.log('GAME_HTML not set: compared with lib-js and the Solidity rules only');

// ---- cheating ----
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
const published = publishable(report);
writeFileSync(new URL('../dist/e2e-report.json', import.meta.url), JSON.stringify(published, null, 1));
assert.equal((await check(published)).verdict, 'OK');

const forged = structuredClone(published);
forged.rounds[0].envelopes[0].option = (forged.rounds[0].envelopes[0].option + 1) % 6;
const caught = await check(forged);
assert.equal(caught.verdict, 'MISMATCH');
console.log(`tampered report caught: ${caught.reason}`);

// an RPC server that hides one envelope
const lying = new Proxy(chain.provider, {
  get(target, key, proxy) {
    if (key === 'provider') return proxy;
    if (key === 'getLogs') return async filter => (await target.getLogs(filter)).slice(1);
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
const hidden = await verify({ provider: lying, engine: engineAddress, roundId: 1, beacons, allowLocal: true });
assert.equal(hidden.verdict, 'MISMATCH');
console.log(`hidden envelope caught: ${hidden.reason}`);

// ---- the second module: a sealed fan vote ----
const vote = await deploy(operator, 'VoteRules', [4]);
const t1 = await chain.now();
const ballot = { openAt: t1, closeAt: t1 + 600, drandRound: roundAtOrAfter(t1 + 900) };
await (await c.openMatch(await vote.getAddress(), ZeroHash, 3n * GWEI, [ballot], { value: parseEther('0.01') })).wait();
const context = { chainId: 31337, engine: engineAddress, matchId: 2, roundId: 4, index: 1, drandRound: ballot.drandRound };
const ballots = [];
for (const [n, v] of voters.slice(0, 6).entries()) ballots.push(await sealEnvelope({ context, signer: v.key, side: 0, option: [0, 0, 2, 2, 1, 3][n] }));
await submitBatches({ signer: operator, engine: engineAddress, roundId: 4, envelopes: ballots });
await chain.warpTo(ballot.closeAt);
const requestId = await wrapper.nextId();
await drawRound({ signer: operator, engine: engineAddress, roundId: 4, gasPrice: GWEI });
await (await wrapper.fulfill(requestId, 7n)).wait();
const voted = await verify({ provider: chain.provider, engine: engineAddress, roundId: 4, beacons, allowLocal: true });
assert.equal(voted.verdict, 'OK', voted.reason);
assert.deepEqual(voted.rounds[0].detail.tied, [0, 2]);
console.log(`fan vote: tie between options 0 and 2, drawn winner ${voted.rounds[0].detail.winner}`);

writeFileSync(new URL('../dist/e2e-beacons.json', import.meta.url), JSON.stringify(Object.fromEntries(beaconCache)));
console.log('E2E PASSED');
// KEEP=1 leaves the chain running, for example to try web/verify.html against it
if (process.env.KEEP) console.log(`KEEP rpc=${chain.url}&chainId=31337&engine=${engineAddress}&roundId=3&localMock=1`);
else {
  chain.stop();
  process.exit(0);
}

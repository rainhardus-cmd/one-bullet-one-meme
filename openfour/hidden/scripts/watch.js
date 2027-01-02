#!/usr/bin/env node
// Watches a Slow Fuse 3 vault and catches a wrong count. Anybody can run it, and it does not need us: it asks a node for what the
// vault keeps, opens every ballot on this computer, and compares.
//   npm ci && npm run watch -- <vault>
// Without a key it only looks, and ends with 1 when a wrong count stands. With KEY_FILE=<file with a wallet's key> it also has the
// vault open the wrong ballot: 4.6 million gas, and half of the liar's bond comes back.
//   COUNT=1         with a key: also do what else a round needs, so that it ends without us: bring drand's key, claim the count (the
//                   bond comes back with the result) and settle
//   RPC=<node>      BNB testnet unless you say otherwise. Use a node that you trust, or your own
//   ONCE=1          look at the newest round once, and end
import { readFileSync } from 'node:fs';
import { Contract, FetchRequest, JsonRpcProvider, Wallet, formatEther, getAddress, keccak256, AbiCoder } from 'ethers';
import { ballotId, context, fetchSignature, read } from '../lib/seal.js';

const NAMES = ['keep', 'buy and burn', 'holders', 'community'];
const ABI = [
  'function roundCount() view returns (uint256)',
  'function getRound(uint256) view returns (tuple(uint64 drandRound, uint40 freezeAt, uint40 closeAt, uint40 openFrom, uint32 quorum, bool settled, uint256[2] beacon))',
  'function getClaim(uint256) view returns (tuple(address by, uint40 at, uint256 bond, bytes32 options, uint256[4] count))',
  'function ballots(uint256) view returns (bytes32[])',
  'function window() view returns (uint256)',
  'function bond() view returns (uint256)',
  'function lightAndClaim(uint256 n, uint256[2] signature, bytes32[] options) payable',
  'function settle()',
  'function refute(uint256 n, uint256 index, uint256[4] u, uint8 c, uint256 nullifier, bytes32[] options)',
  'event Voted(uint256 indexed n, uint256 indexed index, uint256 nullifier, uint256[4] u, uint8 c)',
  'event Claimed(uint256 indexed n, address indexed by, uint256[4] count, bytes32[] options)',
];
const STEP = 4_999; // blocks that public nodes give at once

/** The first block at or after a time. */
async function blockAt(provider, time) {
  const newest = await provider.getBlock('latest');
  let low = 0, high = newest.number;
  for (let back = 2_000; low === 0 && back < newest.number; back *= 4) { // near the end first: public nodes forget old blocks
    if ((await provider.getBlock(newest.number - back)).timestamp < time) low = newest.number - back;
    else high = newest.number - back;
  }
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((await provider.getBlock(middle)).timestamp < time) low = middle + 1; else high = middle;
  }
  return low;
}

async function logs(vault, filter, from, to) {
  const found = [];
  for (let at = from; at <= to; at += STEP + 1) found.push(...await vault.queryFilter(filter, at, Math.min(to, at + STEP)));
  return found;
}

/** Every ballot of round n, and what it says. */
async function open(vault, n, round, signature) {
  const provider = vault.runner.provider ?? vault.runner;
  const [kept, first, last, { chainId }] = await Promise.all([vault.ballots(n), blockAt(provider, Number(round.freezeAt)), provider.getBlockNumber(), provider.getNetwork()]);
  const ballots = [];
  for (const { args } of await logs(vault, vault.filters.Voted(n), first, last))
    ballots[Number(args.index)] = { u: [...args.u], c: Number(args.c), nullifier: args.nullifier };
  // what the node says must be what the vault keeps, or it could hide the one ballot that matters
  for (const [i, id] of [...kept].entries()) if (!ballots[i] || ballotId(ballots[i]) !== BigInt(id)) throw new Error(`the node did not give ballot ${i + 1} of round ${n}`);
  const real = ballots.map((b) => read(b, signature, context({ chainId, vault: BigInt(vault.target), n, nullifier: b.nullifier })));
  return { ballots, real, first, last };
}

/** The standing count of round n against its ballots. (claim[1] is its time: on a list, `at` is a function.) */
export async function inspect(vault, n) {
  const [round, claim] = await Promise.all([vault.getRound(n), vault.getClaim(n)]);
  if (BigInt(claim.by) === 0n) return { n, state: round.settled ? 'no count was needed' : 'no count yet', settled: round.settled };
  // the vault has already checked that this is drand's key
  const { ballots, real, first, last } = await open(vault, n, round, [...round.beacon]);
  const claims = await logs(vault, vault.filters.Claimed(n), first, last);
  const said = claims.map(({ args }) => [...args.options]).find((o) => keccak256(AbiCoder.defaultAbiCoder().encode(['bytes32[]'], [o])) === claim.options);
  if (!said) throw new Error(`the node did not give the count of round ${n}`);
  const wrong = real.findIndex((option, i) => option !== Number((BigInt(said[i >> 7]) >> BigInt((i % 128) * 2)) & 3n));
  const count = [0, 1, 2, 3].map((o) => real.filter((x) => x === o).length);
  return { n, state: wrong < 0 ? 'right' : 'WRONG', settled: round.settled, by: claim.by, count, claimed: claim.count.map(Number), bond: claim.bond, wrong, real, said, ballot: ballots[wrong], until: Number(claim[1]) + Number(await vault.window()) };
}

/** What a round needs to go on, if its time has come. Returns what was done. */
async function goOn(vault, n) {
  const [round, claim, window, ids, now] = await Promise.all([vault.getRound(n), vault.getClaim(n), vault.window(), vault.ballots(n), vault.runner.provider.getBlock('latest').then((b) => BigInt(b.timestamp))]);
  if (round.settled || now < round.openFrom) return;
  const needed = ids.length >= Number(round.quorum);
  if (needed && BigInt(claim.by) === 0n) {
    const signature = round.beacon[0] ? [...round.beacon] : await fetchSignature(round.drandRound);
    const { real } = await open(vault, n, round, signature), words = Array(Math.ceil(real.length / 128)).fill(0n);
    real.forEach((option, i) => (words[i >> 7] |= BigInt(option) << BigInt((i % 128) * 2)));
    const { hash } = await (await vault.lightAndClaim(n, signature, words.map((w) => `0x${w.toString(16).padStart(64, '0')}`), { value: await vault.bond() })).wait();
    return `  counted ${real.length} ballots: ${hash}`;
  }
  if (needed && now < claim[1] + window) return;
  return `  settled: ${(await (await vault.settle()).wait()).hash}`;
}

const text = (count) => count.map((x, i) => `${x} ${NAMES[i]}`).join(', ');
export function describe(r) {
  if (!r.count) return `round ${r.n}: ${r.state}`;
  const lines = [`round ${r.n}: the count by ${r.by} is ${r.state}`, `  ballots: ${text(r.count)}`];
  if (r.state === 'WRONG') lines.push(`  claimed: ${text(r.claimed)}`, `  ballot ${r.wrong + 1} says "${NAMES[r.real[r.wrong]]}", and the count says otherwise`,
    r.settled ? '  nobody caught it in time' : `  it can be refuted until ${new Date(r.until * 1000).toISOString()}, for half of ${formatEther(r.bond)} BNB`);
  return lines.join('\n');
}

export const refute = async (vault, r) => (await vault.refute(r.n, r.wrong, r.ballot.u, r.ballot.c, r.ballot.nullifier, r.said)).wait();

async function main() {
  const address = process.argv[2];
  if (!address) throw new Error('usage: npm run watch -- <vault>');
  const request = new FetchRequest(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com');
  request.timeout = 20_000;
  const provider = new JsonRpcProvider(request, undefined, { cacheTimeout: -1 });
  const wallet = process.env.KEY_FILE && new Wallet(readFileSync(process.env.KEY_FILE, 'utf8').trim(), provider);
  const vault = new Contract(getAddress(address), ABI, wallet || provider), busy = wallet && process.env.COUNT === '1';
  console.log(`watching ${vault.target}${wallet ? `, and refuting from ${wallet.address}` : ', only looking'}${busy ? '. Counting and settling too' : ''}`);
  // a wallet that runs code can refuse BNB, and a bond or a reward that is refused stays in the vault
  if (wallet && await provider.getCode(wallet.address) !== '0x') console.warn('careful: this wallet runs code (EIP-7702). If that refuses BNB, its bond and its reward are lost. Use a fresh one');
  for (let last = '', seen; ; await new Promise((done) => setTimeout(done, 3_000))) {
    try {
      const n = Number(await vault.roundCount());
      if (!n) { if (process.env.ONCE) return 0; continue; }
      const claim = await vault.getClaim(n), { settled } = await vault.getRound(n);
      const key = `${n} ${claim.by} ${claim[1]} ${claim.options} ${settled}`; // nothing new: do not read all ballots again
      if (key === seen) {
        const done = busy && !settled && await goOn(vault, n);
        if (done) console.log(done);
        continue;
      }
      const r = await inspect(vault, n), line = describe(r);
      if (line !== last) console.log(line);
      last = line;
      if (r.state === 'WRONG' && !r.settled && wallet) {
        const receipt = await refute(vault, r);
        console.log(`  caught: ${receipt.hash}, ${Number(receipt.gasUsed).toLocaleString('en')} gas`);
      }
      seen = key;
      if (process.env.ONCE) return r.state === 'WRONG' && !wallet ? 1 : 0;
      if (r.state === 'WRONG' && !r.settled && !wallet) return 1;
    } catch (error) { // a node that is away or behind. Ask again: the window is long
      if (process.env.ONCE) throw error;
      console.error(`  ${error.shortMessage ?? error.message}`);
    }
  }
}
if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());

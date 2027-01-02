// A round on BNB testnet in which the count is claimed wrongly on purpose, and another program catches it.
//   STATE=<file of launch.js> KEY_FILE=<key of a test wallet> WATCHER=<key of another one> [VOTES=32] [RPC=...] [OUT=...] node scripts/false-claim.js
// It costs about 0.06 test BNB: whoever lies loses the bond. The watcher needs 0.053 for a moment, and gets it back.
// Our seats vote. At drand's key this wallet claims that one ballot said something else. scripts/watch.js runs beside it, as a
// stranger would run it: it gets a node and the vault's address, and hears nothing from here. It finds the ballot, has the vault open
// it, claims the right count and settles. Our robot has no part in it.
// Round 2 of 2 January 2027 was made with an earlier version, which waited for our robot instead.
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const { Contract, FeeData, JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } = await import('ethers');
import { seat, ballot } from '../lib/seat.js';
import { fetchSignature } from '../lib/seal.js';

const state = JSON.parse(readFileSync(process.env.STATE, 'utf8')), VAULT = state.vault;
const OPTIONS = Array.from({ length: Number(process.env.VOTES ?? 32) }, () => [1, 1, 2, 3, 0][randomInt(5)]); // what our seats say
const provider = new JsonRpcProvider(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com', 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 500 });
provider.getFeeData = async () => new FeeData(100_000_000n, null, null);
const owner = new Wallet(readFileSync(process.env.KEY_FILE, 'utf8').trim(), provider), signer = new NonceManager(owner);
const { abi } = JSON.parse(readFileSync(new URL('../out/SlowFuse.sol/SlowFuse.json', import.meta.url)));
const vault = new Contract(VAULT, abi, signer);
const files = { wasm: new URL('../lib/semaphore/12.wasm', import.meta.url).pathname, zkey: new URL('../lib/semaphore/12.zkey', import.meta.url).pathname };
const sleep = (s) => new Promise((done) => setTimeout(done, s * 1000));
const time = async () => (await provider.getBlock('latest')).timestamp;
const steps = [];
async function step(what, tx) {
  const receipt = await (await tx).wait();
  const at = (await provider.getBlock(receipt.blockNumber)).timestamp;
  steps.push({ what, at: new Date(at * 1000).toISOString(), gas: Number(receipt.gasUsed), tx: receipt.hash });
  console.log(steps.at(-1).at.slice(11, 19), what, steps.at(-1).gas.toLocaleString('en'), 'gas', receipt.hash);
  return receipt;
}
const before = await provider.getBalance(owner.address);
const last = await vault.roundCount();
if (last !== 0n && !(await vault.getRound(last)).settled) throw new Error('a round is running');
if (before < parseEther('0.06')) throw new Error(`the wallet has only ${formatEther(before)} tBNB`);
const mine = state.secrets.slice(0, OPTIONS.length).map((s) => seat(s));

const pot = await vault.pot(), need = parseEther('0.0021');
if (pot < need) { await step('Fill the pot', signer.sendTransaction({ to: VAULT, value: need - pot })); await sleep(3); }
await step('Start the round', vault.startRound());
const n = Number(last) + 1;
while (Number(await vault.roundCount()) < n) await sleep(1); // public nodes do not all know the newest block yet
const r = await vault.getRound(n);
const watcher = spawn('node', [new URL('watch.js', import.meta.url).pathname, VAULT], { stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...Object.fromEntries(['PATH', 'RPC', 'HTTPS_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), KEY_FILE: process.env.WATCHER, COUNT: '1' } });
watcher.stdout.on('data', (x) => process.stdout.write(String(x).replace(/^/gm, '    watcher | ').replace(/    watcher \| $/, '')));
process.on('exit', () => watcher.kill());
while (!(await vault.frozen())) await sleep(1);
const commitments = [...await vault.commitments()], sent = [];
for (const [i, option] of OPTIONS.entries()) {
  if (Number(r.closeAt) - await time() < 8) throw new Error('too slow'); // rather no round than half a one
  const b = await ballot({ mine: mine[i], option, commitments, drandRound: r.drandRound, where: { chainId: 97, vault: VAULT, n }, files });
  sent.push(await vault.vote(n, b.u, b.c, b.nullifier, [b.proof.a, b.proof.b, b.proof.c], { gasLimit: 700_000 }));
}
for (const [i, tx] of sent.entries()) await step(`Ballot ${i + 1}`, tx);
while (await time() < Number(r.openFrom)) await sleep(0.3);
let signature;
while (!signature) signature = await fetchSignature(r.drandRound).catch(() => sleep(0.3));
const count = (await vault.ballots(n)).length, words = Array(Math.ceil(count / 128)).fill(0n);
const LIE = Math.floor(count / 2);
for (let i = 0; i < count; i++) words[i >> 7] |= BigInt(i === LIE ? (OPTIONS[i] + 3) % 4 : OPTIONS[i]) << BigInt((i % 128) * 2);
const bond = await vault.bond();
const from = (await step(`The wrong claim: one ballot of ${count} is given as something else`, vault.lightAndClaim(n, signature, words.map((w) => `0x${w.toString(16).padStart(64, '0')}`), { value: bond, gasLimit: 900_000 }))).blockNumber;
console.log('bond', formatEther(bond), 'count claimed', (await vault.getClaim(n)).count.map(Number).join(' '));

const seen = new Set();
const names = { Refuted: 'Caught: the vault opens one ballot itself, and the claim is void', Claimed: 'The right claim', Settled: 'The result' };
for (const end = Date.now() + 8 * 60e3; !seen.has('Settled');) {
  if (Date.now() > end) throw new Error('not settled in time');
  await sleep(1);
  for (const log of await provider.getLogs({ address: VAULT, fromBlock: from + 1, toBlock: 'latest' })) {
    const e = vault.interface.parseLog(log);
    if (!e || !names[e.name] || seen.has(log.transactionHash)) continue;
    seen.add(log.transactionHash); seen.add(e.name);
    const receipt = await provider.getTransactionReceipt(log.transactionHash);
    steps.push({ what: names[e.name], at: new Date((await provider.getBlock(receipt.blockNumber)).timestamp * 1000).toISOString(), gas: Number(receipt.gasUsed), tx: receipt.hash, by: receipt.from });
    console.log(steps.at(-1).at.slice(11, 19), names[e.name], steps.at(-1).gas.toLocaleString('en'), 'gas', receipt.hash, e.args.toArray().slice(0, 4).join(' ').slice(0, 120));
  }
}
const spent = before - await provider.getBalance(owner.address);
console.log(`round ${n}, count ${(await vault.getClaim(n)).count.map(Number).join(' ')}, the liar lost ${formatEther(spent)} tBNB in all`);
if (!seen.has('Refuted')) throw new Error('nobody caught it');
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ round: n, bond: formatEther(bond), spent: formatEther(spent), steps }, null, 1));
provider.destroy(); // otherwise it keeps asking for new blocks, and the script never ends

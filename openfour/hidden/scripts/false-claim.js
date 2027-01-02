// A round on BNB testnet in which the count is claimed wrongly on purpose, to see that it is caught.
//   SEATS=<file with the secrets of three seats> KEY_FILE=<key of a test wallet> ROBOT=<url> [RPC=...] [OUT=...] node scripts/false-claim.js
// It costs about 0.052 test BNB: whoever lies loses the bond.
// Three seats vote. At drand's key this wallet claims that every ballot said "community". Then it asks the robot for its status,
// which wakes it, and does nothing else: the robot must find the lie, have the vault open one ballot, and claim the right count.
import { readFileSync, writeFileSync } from 'node:fs';
const { Contract, FeeData, JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } = await import(process.env.ETHERS ?? '../../../engine/node_modules/ethers/lib.esm/index.js');
import { seat, ballot } from '../lib/seat.js';
import { fetchSignature } from '../lib/seal.js';

const VAULT = '0x67D241f7BF8Dd8d24a5ca22bA0565323Fc0C2C79', OPTIONS = [1, 1, 0];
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
if (before < parseEther('0.0535')) throw new Error(`the wallet has only ${formatEther(before)} tBNB`);
const mine = JSON.parse(readFileSync(process.env.SEATS, 'utf8')).secrets.slice(0, OPTIONS.length).map((s) => seat(s));

const pot = await vault.pot(), need = parseEther('0.0021');
if (pot < need) { await step('Fill the pot', signer.sendTransaction({ to: VAULT, value: need - pot })); await sleep(3); }
await step('Start the round', vault.startRound());
const n = Number(last) + 1;
while (Number(await vault.roundCount()) < n) await sleep(1); // public nodes do not all know the newest block yet
const r = await vault.getRound(n);
while (!(await vault.frozen())) await sleep(1);
const commitments = [...await vault.commitments()];
for (const [i, option] of OPTIONS.entries()) {
  const b = await ballot({ mine: mine[i], option, commitments, drandRound: r.drandRound, where: { chainId: 97, vault: VAULT, n }, files });
  await step(`Ballot ${i + 1}`, vault.vote(n, b.u, b.c, b.nullifier, [b.proof.a, b.proof.b, b.proof.c]));
}
while (await time() < Number(r.openFrom)) await sleep(0.3);
let signature;
while (!signature) signature = await fetchSignature(r.drandRound).catch(() => sleep(0.3));
const count = (await vault.ballots(n)).length, words = Array(Math.ceil(count / 128)).fill(0n);
for (let i = 0; i < count; i++) words[i >> 7] |= 3n << BigInt((i % 128) * 2);
const bond = await vault.bond();
const from = (await step('The wrong claim: every ballot said "community"', vault.lightAndClaim(n, signature, words.map((w) => `0x${w.toString(16).padStart(64, '0')}`), { value: bond, gasLimit: 900_000 }))).blockNumber;
console.log('bond', formatEther(bond), 'count claimed', (await vault.getClaim(n)).count.map(Number).join(' '));

await fetch(`${process.env.ROBOT}/status`); // wakes it, as any visitor of the page does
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

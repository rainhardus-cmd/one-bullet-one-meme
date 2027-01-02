// A round on BNB testnet whose whole pot is royalty from trades: nobody tops it up.
//   STATE=<file of launch.js> KEY_FILE=<key of a test wallet> ROBOT=<url> [COUNT=4,9,6,13] [RPC=...] [OUT=...] node scripts/trade-round.js
// The wallet buys and sells the token on PancakeSwap until the token's own tax has filled the pot (about 0.004 test BNB goes to tax, pool
// fee and gas). If the last vote kept a pot that is large enough, it trades nothing. Then it starts a round and our 32 seats vote. The
// robot counts and settles.
// The round of 2 January 2027 at 03:03 UTC was made with an earlier version: three seats, in the first vault.
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const { Contract, FeeData, JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } = await import('ethers');
import { seat, ballot } from '../lib/seat.js';
import { fetchSignature } from '../lib/seal.js';

const state = JSON.parse(readFileSync(process.env.STATE, 'utf8')), VAULT = state.vault, TOKEN = state.token;
// what our seats say, in a random order: how many keep, buy and burn, holders, community
const OPTIONS = (process.env.COUNT ?? '4,9,6,13').split(',').map(Number).flatMap((many, option) => Array(many).fill(option)).map((option) => [randomInt(2 ** 32), option]).sort(([a], [b]) => a - b).map(([, option]) => option);
const WBNB = '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
const provider = new JsonRpcProvider(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com', 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 500 });
provider.getFeeData = async () => new FeeData(100_000_000n, null, null);
const owner = new Wallet(readFileSync(process.env.KEY_FILE, 'utf8').trim(), provider), signer = new NonceManager(owner);
const { abi } = JSON.parse(readFileSync(new URL('../out/SlowFuse.sol/SlowFuse.json', import.meta.url)));
const vault = new Contract(VAULT, abi, signer);
const token = new Contract(TOKEN, ['function founder() view returns (address)', 'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)', 'function canDispatchTax() view returns (bool)', 'function dispatchTax()'], signer);
const router = new Contract(ROUTER, ['function getAmountsOut(uint256,address[]) view returns (uint256[])',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256) payable', 'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)'], signer);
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
if (before < parseEther(await vault.pot() < await vault.MIN_POT() ? '0.009' : '0.003')) throw new Error(`the wallet has only ${formatEther(before)} tBNB`);
const mine = state.secrets.slice(0, OPTIONS.length).map((s) => seat(s));

if (OPTIONS.length > state.secrets.length) throw new Error('more votes than seats');

const MIN_POT = await vault.MIN_POT(), SIZE = parseEther('0.004');
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const first = await provider.getBlockNumber(), potBefore = await vault.pot();
const soon = async () => await time() + 600;
const least = async (amount, path) => (await router.getAmountsOut(amount, path))[1] * 85n / 100n; // 5% tax, and some room
if (await token.allowance(owner.address, ROUTER) < parseEther('100000000000')) await step('Allow the router to sell', token.approve(ROUTER, 2n ** 255n));
for (let i = 1; await vault.pot() < MIN_POT; i++) {
  if (i > 9) throw new Error('the tax does not fill the pot');
  const bought = await step(`Buy ${i}`, router.swapExactETHForTokensSupportingFeeOnTransferTokens(await least(SIZE, [WBNB, TOKEN]), [WBNB, TOKEN], owner.address, await soon(), { value: SIZE, gasLimit: 1_500_000 }));
  // from the receipt, because public nodes do not all know the newest block yet
  const got = bought.logs.filter((l) => l.address.toLowerCase() === TOKEN.toLowerCase() && l.topics[0] === TRANSFER && BigInt(l.topics[2]) === BigInt(owner.address)).reduce((sum, l) => sum + BigInt(l.data), 0n);
  await sleep(1);
  await step(`Sell ${i}`, router.swapExactTokensForETHSupportingFeeOnTransferTokens(got, await least(got, [TOKEN, WBNB]), [TOKEN, WBNB], owner.address, await soon(), { gasLimit: 2_500_000 }));
  await sleep(2);
  if (await token.canDispatchTax()) await step('Send the tax on', token.dispatchTax({ gasLimit: 2_500_000 }));
  await sleep(2);
  console.log('   pot', formatEther(await vault.pot()));
}
const forward = await token.founder(), sumOf = (list) => list.reduce((sum, e) => sum + e.amount, 0n);
let paid = [];
for (let i = 0; i < 20 && sumOf(paid) !== await vault.pot() - potBefore; i++, await sleep(1)) {
  paid = (await provider.getLogs({ address: VAULT, fromBlock: first + 1, toBlock: 'latest', topics: [vault.interface.getEvent('Received').topicHash] })).map((log) => vault.interface.parseLog(log).args);
}
if (sumOf(paid) !== await vault.pot() - potBefore) throw new Error('the payments do not add up to the pot');
if (paid.some((e) => e.sender !== forward)) throw new Error('somebody else paid into the pot');
const royalty = sumOf(paid);
console.log(`royalty ${formatEther(royalty)} BNB in ${paid.length} payments, all sent by OpenFour's ForwardVault; the pot had ${formatEther(potBefore)} before`);
await step('Start the round', vault.startRound());
const n = Number(last) + 1;
while (Number(await vault.roundCount()) < n) await sleep(1); // public nodes do not all know the newest block yet
const r = await vault.getRound(n);
while (!(await vault.frozen())) await sleep(1);
const commitments = [...await vault.commitments()], sent = [];
for (const [i, option] of OPTIONS.entries()) {
  if (Number(r.closeAt) - await time() < 8) { console.log(`only ${i} ballots: voting closes`); break; }
  const b = await ballot({ mine: mine[i], option, commitments, drandRound: r.drandRound, where: { chainId: 97, vault: VAULT, n }, files });
  sent.push(await vault.vote(n, b.u, b.c, b.nullifier, [b.proof.a, b.proof.b, b.proof.c], { gasLimit: 700_000 }));
}
for (const [i, tx] of sent.entries()) await step(`Ballot ${i + 1}`, tx);
while (await time() < Number(r.openFrom)) await sleep(0.3);
const from = await provider.getBlockNumber() - 20;
await fetch(`${process.env.ROBOT}/status`); // wakes it, as any visitor of the page does
const seen = new Set();
const names = { Claimed: 'The count', Settled: 'The result' };
for (const end = Date.now() + 8 * 60e3; !seen.has('Settled');) {
  if (Date.now() > end) throw new Error('not settled in time');
  await sleep(1);
  for (const log of await provider.getLogs({ address: VAULT, fromBlock: from, toBlock: 'latest' })) {
    const e = vault.interface.parseLog(log);
    if (!e || !names[e.name] || seen.has(log.transactionHash)) continue;
    seen.add(log.transactionHash); seen.add(e.name);
    const receipt = await provider.getTransactionReceipt(log.transactionHash);
    steps.push({ what: names[e.name], at: new Date((await provider.getBlock(receipt.blockNumber)).timestamp * 1000).toISOString(), gas: Number(receipt.gasUsed), tx: receipt.hash, by: receipt.from });
    console.log(steps.at(-1).at.slice(11, 19), names[e.name], steps.at(-1).gas.toLocaleString('en'), 'gas', receipt.hash, e.args.toArray().slice(0, 4).join(' ').slice(0, 120));
  }
}
const spent = before - await provider.getBalance(owner.address);
console.log(`round ${n}, count ${(await vault.getClaim(n)).count.map(Number).join(' ')}, the wallet paid ${formatEther(spent)} tBNB in all`);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ round: n, royalty: formatEther(royalty), payments: paid.length, potBefore: formatEther(potBefore), spent: formatEther(spent), steps }, null, 1));
provider.destroy(); // otherwise it keeps asking for new blocks, and the script never ends

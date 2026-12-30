// One Slow Fuse round for a real OpenFour tax token, from an empty OpenFour set to the bought-back tokens.
//   KIT=<openfour-docs>/developer/fork-deploy node scripts/round.js            on a LOCAL FORK, about a minute
//   KIT=... LIVE=1 KEY_FILE=<throwaway key> node scripts/round.js              on public BNB testnet, about an hour
// The kit deploys fresh proxies of OpenFour's own testnet code: Core, TaxToken, TaxVaultRegistry, ForwardVault.
// Fork only: free balances, a warped clock, and a beacon with a test key, because drand has not signed the future yet.
// Eight voters follow the script below. All belong to whoever runs it, so this tests the machine, not a crowd.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { AbiCoder, Contract, ContractFactory, FeeData, JsonRpcProvider, NonceManager, Wallet, concat, formatEther, id, keccak256, parseEther } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { bn254 } from '@noble/curves/bn254';
import { EVMNET, seal, read, context, hashToPoint, fetchSignature } from '../lib/seal.js';

const live = process.env.LIVE === '1';
const ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
const REMOTE = process.env.RPC || 'https://bsc-testnet-rpc.publicnode.com';
const OPTIONS = ['keep', 'buy and burn', 'holders', 'community'];
const VOTERS = [ // [name, millions of tokens, option]
  ['Ava', 300, 1], ['Ben', 260, 2], ['Cleo', 180, 1], ['Dan', 120, 0], ['Eve', 90, 3],
  ['Sly, first wallet', 200, 1], ['Sly, second wallet', 200, 2], // bets on both sides, hoping to open only one
  ['Copycat', 50, null], // sends Ava's ballot again as its own
];
if (!process.env.KIT) throw new Error('set KIT to developer/fork-deploy of a checkout of openfour-docs');
const work = resolve(process.env.WORK || (live ? 'live-run' : `/tmp/slow-fuse-${process.pid}`));
mkdirSync(work, { recursive: true });

let url = REMOTE;
if (!live) {
  url = 'http://127.0.0.1:8597';
  const anvil = spawn('anvil', ['--port', '8597', '--fork-url', REMOTE, '--chain-id', '97', '--block-time', '1', '--hardfork', 'prague', '--gas-price', '100000000', '--block-base-fee-per-gas', '0', '--silent'], { stdio: 'inherit' });
  process.on('exit', () => anvil.kill());
}
const provider = new JsonRpcProvider(url, 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: live ? 1000 : 100, batchMaxCount: live ? 10 : 100 });
for (let i = 0; ; i++) {
  try { await provider.getBlockNumber(); break; } catch (error) { if (i > 300) throw error; await sleep(0.2); }
}
const GAS_PRICE = 100_000_000n; // 0.1 gwei, what BNB testnet asks
provider.getFeeData = async () => new FeeData(GAS_PRICE, null, null);
function sleep(seconds) { return new Promise((done) => setTimeout(done, seconds * 1000)); }

// every wallet comes from one throwaway key, so a stopped run can go on
const master = live ? readFileSync(process.env.KEY_FILE, 'utf8').trim() : id('slow fuse fork');
const owner = new Wallet(master, provider);
const voters = VOTERS.map(([name, amount, option], i) => ({ name, option, amount: parseEther(String(amount * 1e6)), wallet: new Wallet(keccak256(concat([master, new Uint8Array([i])])), provider) }));
if (!live) await provider.send('anvil_setBalance', [owner.address, '0x' + parseEther('0.05').toString(16)]); // what the public run gets

const stateFile = join(work, 'state.json');
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { steps: {} };
const save = () => writeFileSync(stateFile, JSON.stringify(state, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
/** Send a transaction once, even if the script is started again. */
async function step(name, make) {
  let s = state.steps[name];
  if (!s) {
    const tx = await make();
    s = state.steps[name] = { hash: tx.hash };
    save();
  }
  const receipt = await provider.waitForTransaction(s.hash, 1, 120_000);
  if (!receipt || receipt.status !== 1) throw new Error(`${name} failed: ${s.hash}`);
  if (!s.gas) {
    const block = await provider.getBlock(receipt.blockNumber);
    Object.assign(s, { gas: Number(receipt.gasUsed), time: block.timestamp, from: receipt.from });
    save();
    console.log(`${new Date(block.timestamp * 1000).toISOString().slice(11, 19)}  ${name}  ${s.gas.toLocaleString('en')} gas  ${s.hash}`);
  }
  return receipt;
}
const chainTime = async () => (await provider.getBlock('latest')).timestamp;
async function until(when) {
  const time = Number(when);
  if (live) {
    for (let now; (now = await chainTime()) < time;) await sleep(Math.min(20, time - now));
  } else if (await chainTime() < time) {
    await provider.send('evm_setNextBlockTimestamp', [time]);
    await provider.send('evm_mine', []);
  }
}

/** Gas used by `owner` since a block (fork only, where few blocks have transactions). */
async function gasOf(first) {
  if (live) return Object.values(state.steps).reduce((sum, x) => sum + x.gas, 0);
  let sum = 0;
  for (let b = first; b <= await provider.getBlockNumber(); b++) {
    for (const receipt of await provider.send('eth_getBlockReceipts', ['0x' + b.toString(16)])) sum += Number(receipt.gasUsed);
  }
  return sum;
}

// ---- OpenFour, by its own kit, with a tax token whose founder share goes to our vault
const kit = join(work, 'kit', 'fork-deploy');
if (!existsSync(kit)) {
  cpSync(process.env.KIT, kit, { recursive: true, filter: (path) => !path.includes('node_modules') });
  execFileSync('npm', ['ci', '--silent', '--no-audit', '--no-fund'], { cwd: kit, stdio: 'inherit' });
  const patch = (file, edits) => {
    let source = readFileSync(join(kit, file), 'utf8');
    for (const [a, b] of edits) { if (!source.includes(a)) throw new Error(`the kit changed: ${a}`); source = source.replace(a, b); }
    writeFileSync(join(kit, file), source);
  };
  // ethers keeps the nonce for 250 ms, too long for a local chain; and the token shares 20% of its tax with holders
  const noCache = ['new ethers.JsonRpcProvider(rpc)', 'new ethers.JsonRpcProvider(rpc, undefined, { cacheTimeout: -1, pollingInterval: 100 })'];
  patch('fork-from-chain.js', [noCache]);
  patch('create-test-preset.js', [noCache, ['rateFounder: "100"', 'rateFounder: "80"'], ['rateHolder: "0"', 'rateHolder: "20"'],
    ['buyFeeRate: "100"', 'buyFeeRate: "500"'], ['sellFeeRate: "100"', 'sellFeeRate: "500"']]);
}
const proxy = Object.fromEntries(['HTTPS_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));
const kitRun = (script, extra = {}) => execFileSync('node', [script], { cwd: kit, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28,
  env: { PATH: process.env.PATH, HOME: kit, ...(live ? proxy : {}),
    RPC_URL: url, DEPLOYER_PRIVATE_KEY: master, ...extra } });
const forkJson = join(kit, 'out/fork-deployment.json');
state.start ??= { balance: (await provider.getBalance(owner.address)).toString(), block: await provider.getBlockNumber() };
save();
if (!state.openFour) {
  const before = await provider.getTransactionCount(owner.address);
  kitRun('fork-from-chain.js');
  state.openFour = { transactions: (await provider.getTransactionCount(owner.address)) - before };
  save();
  console.log(`OpenFour set deployed in ${state.openFour.transactions} transactions`);
}

const testSecret = live ? null : BigInt(JSON.parse(readFileSync(new URL('../test/seal.json', import.meta.url))).testSecret);
const G2 = bn254.G2.ProjectivePoint;
const net = live ? EVMNET : { ...EVMNET, key: (({ x, y }) => [x.c0, x.c1, y.c0, y.c1])(G2.BASE.multiply(testSecret).toAffine()) };
const signatureFor = async (round) => {
  if (!live) { const { x, y } = hashToPoint(round).multiply(testSecret).toAffine(); return [x, y]; }
  for (let i = 0; ; i++) { try { return await fetchSignature(round); } catch (error) { if (i > 60) throw error; await sleep(2); } }
};

const signer = new NonceManager(owner);
const artifact = JSON.parse(readFileSync(new URL('../out/SlowFuse.sol/SlowFuse.json', import.meta.url)));
const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, signer);
const template = factory.attach((await step('Deploy the Slow Fuse template', async () => (await factory.deploy(ROUTER, net.key)).deploymentTransaction())).contractAddress);

const community = voters[4].wallet.address;
if (!state.token) {
  kitRun('create-test-preset.js', { FORK_JSON: forkJson, PRESET: 'bondingTaxV1', FORWARD_VAULT: '1', TAX_VAULT_TEMPLATE: template.target,
    TAX_VAULT_INIT_DATA: AbiCoder.defaultAbiCoder().encode(['address', 'uint32'], [community, 600]), RAISE_AMOUNT: '0.01', BUY_BUDGET: '0.012' });
  state.token = JSON.parse(readFileSync(join(kit, 'out/create-test-preset-result.json'), 'utf8')).results[0].token;
  save();
  signer.reset();
}
const token = new Contract(state.token, ['function founder() view returns (address)', 'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)', 'function tokenPhase() view returns (uint8)',
  'function canDispatchTax() view returns (bool)', 'function dispatchTax()'], signer);
const forward = new Contract(await token.founder(), ['function clonedVault() view returns (address)', 'function template() view returns (address)'], provider);
const vault = factory.attach(await forward.clonedVault()).connect(signer);
if ((await forward.template()) !== template.target || (await vault.taxVaultToken()) !== state.token) throw new Error('OpenFour did not bind our vault');
if (Number(await token.tokenPhase()) !== 3) throw new Error('the token did not reach the pool');
if (state.steps['Send the tax to the vault'] || await token.canDispatchTax()) await step('Send the tax to the vault', () => token.dispatchTax());
state.vault = vault.target;
state.taxInPot ??= (await vault.pot()).toString();
save();
console.log(`token ${state.token}\nvault ${vault.target}\ntax in the pot ${formatEther(state.taxInPot)} BNB`);

// ---- the round
await step('Top up the pot', () => signer.sendTransaction({ to: vault.target, value: parseEther('0.01') }));
const OPEN_FEE = await vault.OPEN_FEE();
const gasMoney = OPEN_FEE + parseEther('0.0003');
for (const v of voters) {
  await step(`${v.name}: gets tokens`, () => token.transfer(v.wallet.address, v.amount));
  await step(`${v.name}: gets gas money`, () => signer.sendTransaction({ to: v.wallet.address, value: gasMoney }));
}
await step('Start the round', () => vault.startRound());
const n = await vault.roundCount();
const r = await vault.getRound(n);
const ctx = (v) => context({ chainId: 97, vault: vault.target, n, voter: v.wallet.address });
state.ballots ??= {};
for (const v of voters) {
  v.ballot = state.ballots[v.name] ??= v.option === null ? state.ballots.Ava : seal(v.option, r.drandRound, ctx(v), { key: net.key });
  save();
}
await Promise.all(voters.map(async (v) => {
  const s = new NonceManager(v.wallet);
  await step(`${v.name}: approves`, () => token.connect(s).approve(vault.target, v.amount));
  await step(`${v.name}: votes`, () => vault.connect(s).vote(v.ballot.u, v.ballot.c, v.amount, { value: OPEN_FEE }));
}));

await until(r.openFrom);
const signature = await signatureFor(r.drandRound);
// nobody but `owner` opens: the voters are not asked
const ballots = [...voters].sort((a, b) => (a.amount < b.amount ? 1 : -1)).map((v) => ({ voter: v.wallet.address, u: v.ballot.u, c: v.ballot.c }));
await step('Bring drand’s signature', () => vault.light(n, signature));
for (let i = 0; i < ballots.length; i += 4) await step(`Open ballots ${i + 1} to ${i + 4}`, () => vault.open(n, ballots.slice(i, i + 4)));
await step('Settle', () => vault.settle());

const done = await vault.getRound(n);
const expected = [0n, 0n, 0n, 0n];
for (const v of voters) {
  const says = read({ u: v.ballot.u.map(BigInt), c: v.ballot.c }, signature, ctx(v));
  if (v.option !== null && says !== v.option) throw new Error(`${v.name} opened as something else`);
  expected[says] += v.amount;
  console.log(`${v.name}: ${OPTIONS[says]}${v.option === null ? ' (the copy says something else than Ava’s ballot, or the same by a 1 in 4 chance)' : ''}`);
}
if (expected.some((w, i) => w !== done.weight[i])) throw new Error('the count on chain is not the count of the ballots');
state.count = done.weight.map((w) => formatEther(w));
console.log('count on chain:', OPTIONS.map((o, i) => `${o} ${state.count[i]}`).join(', '));

const budget = await vault.burnBudget();
if (budget !== 0n || state.steps['Buy back and burn']) {
  await until(BigInt(await vault.observedAt()) + 1805n);
  const dead = '0x000000000000000000000000000000000000dEaD';
  const before = await token.balanceOf(dead);
  await step('Buy back and burn', () => vault.executeBurn());
  state.burned ??= formatEther((await token.balanceOf(dead)) - before);
  console.log(`burned ${state.burned} tokens`);
}
await until(r.closeAt + 900n);
// one by one and with gas to spare: the tax token sometimes does its own work inside a transfer
for (const v of voters) await step(`${v.name}: tokens back`, () => vault.connect(v.wallet).unlock({ gasLimit: 1_500_000 }));
for (const v of voters) if ((await vault.locked(v.wallet.address)) !== 0n) throw new Error(`${v.name}'s tokens are still locked`);
state.spent = formatEther(BigInt(state.start.balance) - (await provider.getBalance(owner.address)));
save();
state.kitGas ??= await gasOf(state.start.block + 1);
save();
console.log(`gas used by this wallet since the start: ${state.kitGas.toLocaleString('en')}`);
console.log(`all checks passed. BNB spent, voters' gas money included: ${state.spent}`);
process.exit(0);

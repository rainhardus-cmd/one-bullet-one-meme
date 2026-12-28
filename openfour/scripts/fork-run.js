// One run on a LOCAL FORK of BNB testnet (chain 97). Nothing is sent to a real network.
// Real: SealDrawEngine, the Chainlink VRF wrapper (request), PancakeSwap V2, OpenFour (its fork-deploy kit
// deploys fresh proxies of the testnet implementations: Core, TaxToken, TaxVaultRegistry, ForwardVault).
// Mocked: the BNB balances, the clock (warped), the VRF answer (we play the wrapper), and sigma, which
// comes from the sealer because the drand signature for a warped time does not exist yet.
//   KIT=/path/to/openfour-docs/developer/fork-deploy node scripts/fork-run.js
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, ContractFactory, Interface, JsonRpcProvider, Wallet, NonceManager, getBytes, parseEther, formatEther, hexlify, AbiCoder, keccak256 } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { ENGINE_ABI } from '../../engine/lib-js/abi.js';
import { domain, ENVELOPE_TYPES, plaintext } from '../../engine/lib-js/envelope.js';
import { seal } from './seal-with-sigma.js';

const FORK_RPC = process.env.FORK_RPC || 'https://bsc-testnet-rpc.publicnode.com';
const ENGINE = '0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2';
const ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
const PORT = 8597;
const url = `http://127.0.0.1:${PORT}`;
if (!process.env.KIT) throw new Error('set KIT to developer/fork-deploy of a checkout of openfour-docs (after npm install)');

const anvil = spawn('anvil', ['--port', String(PORT), '--fork-url', FORK_RPC, '--chain-id', '97', '--block-time', '1', '--silent'], { stdio: 'inherit' });
process.on('exit', () => anvil.kill());
const provider = new JsonRpcProvider(url, 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 100 });
for (let i = 0; ; i++) {
  try { await provider.getBlockNumber(); break; } catch (err) { if (i > 300) throw err; await new Promise(r => setTimeout(r, 200)); }
}

// throwaway keys that exist only for this run
const fresh = async () => { const w = Wallet.createRandom(); await provider.send('anvil_setBalance', [w.address, '0x' + parseEther('100').toString(16)]); return w; };
const deployerKey = await fresh();
const deployer = new NonceManager(deployerKey.connect(provider));
const gas = {};
const send = async (name, promise) => { const r = await (await promise).wait(); gas[name] = Number(r.gasUsed); return r; };
const warp = async t => { await provider.send('evm_setNextBlockTimestamp', [Number(t)]); await provider.send('evm_mine', []); };

// ---- OpenFour: its own kit, in a scratch copy, with the tax token also paying holders
const kit = join(mkdtempSync(join(tmpdir(), 'kit-')), 'fork-deploy'); // one level down: the kit also reads ../.env
cpSync(process.env.KIT, kit, { recursive: true });
const patch = (file, edits) => {
  let source = readFileSync(join(kit, file), 'utf8');
  for (const [a, b] of edits) { if (!source.includes(a)) throw new Error(`kit changed: ${a}`); source = source.replace(a, b); }
  writeFileSync(join(kit, file), source);
};
// ethers caches the nonce for 250 ms, which is too long for a local chain
const noCache = ['new ethers.JsonRpcProvider(rpc)', 'new ethers.JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 })'];
patch('fork-from-chain.js', [noCache]);
patch('create-test-preset.js', [noCache, ['rateFounder: "100"', 'rateFounder: "80"'], ['rateHolder: "0"', 'rateHolder: "20"'],
  ['buyFeeRate: "100"', 'buyFeeRate: "500"'], ['sellFeeRate: "100"', 'sellFeeRate: "500"']]);
const env = { PATH: process.env.PATH, HOME: kit, RPC_URL: url, DEPLOYER_PRIVATE_KEY: deployerKey.privateKey };
const run = (script, extra = {}) => execFileSync('node', [script], { cwd: kit, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'inherit'] });
const nonceBefore = await provider.getTransactionCount(deployerKey.address);
run('fork-from-chain.js');
const kitTxs = (await provider.getTransactionCount(deployerKey.address)) - nonceBefore;
deployer.reset();

// ---- our template, on the real engine and router
const artifact = JSON.parse(readFileSync(new URL('../out/SealedRoyalty.sol/SealedRoyalty.json', import.meta.url)));
const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, deployer);
const template = await factory.deploy(ENGINE, ROUTER);
gas.deployTemplate = Number((await template.deploymentTransaction().wait()).gasUsed);

// ---- a tax token whose royalty vault is ours, bought to sell-out so it moves to the pool
const community = Wallet.createRandom().address;
const initData = AbiCoder.defaultAbiCoder().encode(['address', 'uint32', 'uint32'], [community, 600, 3600]);
run('create-test-preset.js', { FORK_JSON: join(kit, 'out/fork-deployment.json'), PRESET: 'bondingTaxV1', FORWARD_VAULT: '1',
  TAX_VAULT_TEMPLATE: await template.getAddress(), TAX_VAULT_INIT_DATA: initData, RAISE_AMOUNT: '2', BUY_BUDGET: '6' });
deployer.reset();
const result = JSON.parse(readFileSync(join(kit, 'out/create-test-preset-result.json'), 'utf8')).results[0];
const tokenAddress = result.token;
const token = new Contract(tokenAddress, [
  'function founder() view returns (address)', 'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)',
  'function tokenPhase() view returns (uint8)', 'function canDispatchTax() view returns (bool)', 'function dispatchTax()',
  'function totalManualRewards() view returns (uint256)'], deployer);
const forward = new Contract(await token.founder(), ['function clonedVault() view returns (address)', 'function template() view returns (address)'], provider);
const royalty = factory.attach(await forward.clonedVault()).connect(deployer);
if (await token.canDispatchTax()) await send('dispatchTax', token.dispatchTax());
const info = { tokenPhase: Number(await token.tokenPhase()), forwardVaultTemplate: (await forward.template()) === (await template.getAddress()),
  boundToToken: (await royalty.taxVaultToken()) === tokenAddress, potFromTax: formatEther(await royalty.pot()) };
console.log(info);
if (info.tokenPhase !== 3 || (await royalty.pot()) < parseEther('0.01')) throw new Error('setup did not reach the expected state');

// ---- voters
const engine = new Contract(ENGINE, ENGINE_ABI, deployer);
const wrapper = await engine.wrapper();
const voters = [];
for (let i = 0; i < 2; i++) {
  const w = (await fresh()).connect(provider);
  await send('giveTokens', token.transfer(w.address, parseEther('200000000'))); // 2% of supply each
  voters.push({ wallet: w, signer: new NonceManager(w) });
}

async function round(options, { draw = false } = {}) {
  await send('startRound', royalty.startRound({ value: parseEther('0.02') }));
  const n = await royalty.roundCount();
  const r = await royalty.getRound(n);
  const context = { chainId: 97, engine: ENGINE, matchId: r.matchId, roundId: r.engineRound, index: 1, drandRound: r.drandRound };
  const votes = [];
  for (const [i, voter] of voters.entries()) {
    const { address } = voter.wallet;
    const { ciphertext, sigma } = await seal(r.drandRound, plaintext(context, 0, address, options[i]));
    const signature = await voter.wallet.signTypedData(domain(97, ENGINE), ENVELOPE_TYPES, { roundId: r.engineRound, side: 0, ciphertextHash: keccak256(ciphertext) });
    const amount = (await royalty.locked(address)) === 0n ? parseEther('200000000') : 0n;
    if (amount) await send('approve', token.connect(voter.signer).approve(await royalty.getAddress(), amount));
    await send('vote', royalty.connect(voter.signer).vote(ciphertext, amount, signature));
    votes.push({ address, ciphertext, sigma });
  }
  await warp(r.closeAt);
  if (draw) {
    const receipt = await send('draw', engine.draw(r.engineRound, { gasPrice: 1_000_000_000n }));
    const requestId = receipt.logs.map(l => engine.interface.parseLog(l)).find(e => e?.name === 'DrawRequested').args.requestId;
    await provider.send('anvil_impersonateAccount', [wrapper]); // MOCK: the VRF answer
    await provider.send('anvil_setBalance', [wrapper, '0x' + parseEther('1').toString(16)]);
    const data = new Interface(['function rawFulfillRandomWords(uint256,uint256[])']).encodeFunctionData('rawFulfillRandomWords', [requestId, [BigInt(keccak256('0x01'))]]);
    const hash = await provider.send('eth_sendTransaction', [{ from: wrapper, to: ENGINE, data, gas: '0x30d40' }]);
    await provider.waitForTransaction(hash);
  }
  await warp(r.openFrom);
  for (const v of votes) await send('open', royalty.open(n, v.address, v.ciphertext, v.sigma));
  await warp(r.openUntil);
  const before = { pot: await royalty.pot(), community: await provider.getBalance(community), holders: await token.totalManualRewards() };
  const receipt = await send('settle', royalty.settle());
  const done = receipt.logs.map(l => royalty.interface.parseLog(l)).find(e => e?.name === 'Settled').args;
  console.log(`round ${n}: option ${done.option}, done ${done.done}, pot ${formatEther(before.pot)} -> ${formatEther(await royalty.pot())}, ` +
    `community +${formatEther((await provider.getBalance(community)) - before.community)}, holders +${formatEther((await token.totalManualRewards()) - before.holders)}`);
}

const refill = async () => { // a plain donation, so that the next round has something to decide
  await send('donate', deployer.sendTransaction({ to: royalty.target, value: parseEther('0.05') }));
};

await round([2, 3], { draw: true }); // a tie: the engine's number picks holders or community
await refill();
await round([1, 1]); // buy and burn
const dead = '0x000000000000000000000000000000000000dEaD';
await warp((await provider.getBlock('latest')).timestamp + 1800);
const burned = await token.balanceOf(dead);
const budget = await royalty.burnBudget();
await send('executeBurn', royalty.executeBurn());
console.log(`burn: spent ${formatEther(budget - (await royalty.burnBudget()))} of ${formatEther(budget)} BNB, dead address +${formatEther((await token.balanceOf(dead)) - burned)} tokens`);
await refill();
await round([2, 2]); // holders
await refill();
await round([3, 3]); // community
await send('unlock', royalty.connect(voters[0].signer).unlock());
console.log({ unlocked: formatEther(await token.balanceOf(voters[0].wallet.address)), kitTxs, gas });
process.exit(0);

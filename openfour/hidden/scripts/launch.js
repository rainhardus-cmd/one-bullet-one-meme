// A new OpenFour tax token whose founder share goes to a Slow Fuse 3 vault, on the OpenFour set that
// one-bullet-one-meme/openfour/scripts/round.js deployed before.
//   WORK=<folder with kit/ and state> KEY_FILE=<throwaway key> [LIVE=1] node scripts/launch.js
// Without LIVE=1 it does the same on a local copy of BNB testnet, with the wallet's real balance.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
const { AbiCoder, Contract, ContractFactory, FeeData, JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } = await import('ethers');
import { EVMNET } from '../lib/seal.js';
import { seat } from '../lib/seat.js';

const live = process.env.LIVE === '1';
const REMOTE = process.env.RPC || 'https://bsc-testnet-rpc.publicnode.com';
const ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
const COMMUNITY = '0x5526f1A67efCe1ec07d2495377f45ECc2230adCb';
const [VOTE, SEATS] = [180, 199]; // three minutes; a seat costs about half a percent, and one ballot is a quorum
const work = resolve(process.env.WORK), kit = join(work, 'kit/fork-deploy');
// At most 100 seats for one wallet: on testnet our robot takes the visitors' seats with its own. A real coin needs 2% or less.
const OURS = Number(process.env.OURS ?? 32); // the vault asks for 16 seats, and the first visitor should find a crowd. The page says that they are ours
const stateFile = join(work, live ? 'launch.json' : 'launch-fork.json');
const state = live && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 1));
const key = readFileSync(process.env.KEY_FILE, 'utf8').trim();

let url = REMOTE;
if (!live) {
  url = 'http://127.0.0.1:8598';
  const anvil = spawn('anvil', ['--port', '8598', '--fork-url', REMOTE, '--chain-id', '97', '--block-time', '1', '--hardfork', 'prague', '--gas-price', '100000000', '--block-base-fee-per-gas', '0', '--silent'], { stdio: 'inherit' });
  process.on('exit', () => anvil.kill());
}
const provider = new JsonRpcProvider(url, 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: live ? 1000 : 100 });
for (let i = 0; ; i++) { try { await provider.getBlockNumber(); break; } catch (error) { if (i > 150) throw error; await new Promise((r) => setTimeout(r, 200)); } }
provider.getFeeData = async () => new FeeData(100_000_000n, null, null);
const owner = new Wallet(key, provider), signer = new NonceManager(owner);
if (!live && process.env.TOPUP) await provider.send('anvil_setBalance', [owner.address, `0x${parseEther(process.env.TOPUP).toString(16)}`]); // only on the local copy
const before = await provider.getBalance(owner.address);
console.log(`${live ? 'PUBLIC TESTNET' : 'local copy'}, wallet ${owner.address}, ${formatEther(before)} tBNB`);

const artifact = (name) => JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url)));
async function deploy(name, args = []) {
  if (state[name]) return state[name];
  const { abi, bytecode } = artifact(name);
  let code = bytecode.object;
  for (const file of Object.values(bytecode.linkReferences)) for (const [lib, places] of Object.entries(file)) for (const { start } of places)
    code = code.slice(0, 2 + 2 * start) + state[lib].slice(2).toLowerCase() + code.slice(42 + 2 * start);
  const contract = await new ContractFactory(abi, code, signer).deploy(...args);
  const receipt = await contract.deploymentTransaction().wait();
  state[name] = receipt.contractAddress; state[`${name} tx`] = receipt.hash; save();
  console.log(name, receipt.contractAddress, Number(receipt.gasUsed).toLocaleString('en'), 'gas');
  return receipt.contractAddress;
}
await deploy('Seal');
await deploy('SemaphoreVerifier');
const template = await deploy('SlowFuse', [ROUTER, state.SemaphoreVerifier, EVMNET.key]);

if (!state.token) {
  const proxy = Object.fromEntries(['HTTPS_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));
  execFileSync('node', ['create-test-preset.js'], { cwd: kit, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28,
    env: { PATH: process.env.PATH, HOME: kit, ...(live ? proxy : {}), RPC_URL: url, DEPLOYER_PRIVATE_KEY: key,
      FORK_JSON: join(kit, 'out/fork-deployment.json'), PRESET: 'bondingTaxV1', FORWARD_VAULT: '1', TAX_VAULT_TEMPLATE: template,
      TAX_VAULT_INIT_DATA: AbiCoder.defaultAbiCoder().encode(['address', 'uint32', 'uint16', 'uint16', 'address', 'uint16'], [COMMUNITY, VOTE, SEATS, 100, owner.address, 2500]),
      RAISE_AMOUNT: process.env.RAISE || '0.005', BUY_BUDGET: process.env.BUY || '0.006' } });
  state.token = JSON.parse(readFileSync(join(kit, 'out/create-test-preset-result.json'), 'utf8')).results[0].token;
  save();
  signer.reset();
}
const token = new Contract(state.token, ['function founder() view returns (address)', 'function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)',
  'function tokenPhase() view returns (uint8)', 'function canDispatchTax() view returns (bool)', 'function dispatchTax()', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)'], signer);
const forward = new Contract(await token.founder(), ['function clonedVault() view returns (address)', 'function template() view returns (address)'], provider);
state.vault = await forward.clonedVault();
const vault = new Contract(state.vault, artifact('SlowFuse').abi, signer);
if ((await forward.template()) !== template || (await vault.taxVaultToken()) !== state.token) throw new Error('OpenFour did not bind our vault');
if (Number(await token.tokenPhase()) !== 3) throw new Error('the token did not reach the pool');
if (await token.canDispatchTax()) await (await token.dispatchTax()).wait();
// The robot of the live vote pays for visitors' seats. 
const ROBOT = '0x4c0899be6BA4C3b30964B71a665b23c540727f7c';
if (!state.robotPaid) { await (await token.transfer(ROBOT, parseEther('6000000000'))).wait(); state.robotPaid = true; save(); }
if (!state.ours) {
  state.secrets ??= Array.from({ length: OURS }, () => String(seat().secret)); save(); // kept next to the key, never published
  const price = (await token.totalSupply() + 198n) / 199n;
  await (await token.approve(vault.target, price * BigInt(OURS))).wait();
  for (let i = 0; i < OURS; i += 16) await (await vault.join(state.secrets.slice(i, i + 16).map((x) => seat(x).commitment))).wait();
  state.ours = OURS; save();
}
state.pot = formatEther(await vault.pot()); state.seats = Number(await vault.seats()); state.votePeriod = Number(await vault.votePeriod());
state.held = formatEther(await token.balanceOf(owner.address)); state.supply = formatEther(await token.totalSupply());
state.spent = formatEther(before - await provider.getBalance(owner.address));
save();
state.taken = (await vault.commitments()).filter(Boolean).length; state.robotHas = formatEther(await token.balanceOf(ROBOT));
console.log(JSON.stringify({ ...state, secrets: undefined }, null, 1));
process.exit(0);

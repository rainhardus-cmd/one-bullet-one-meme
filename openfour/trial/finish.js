// Open and settle a trial without the page: anyone may. For people who use a command line; everybody
// else can open the trial page with the trial's link in any wallet and press the same two buttons.
//   PRIVATE_KEY=<a throwaway testnet key with a little tBNB> node trial/finish.js <setup transaction hash>
import { Contract, JsonRpcProvider, Wallet, NonceManager } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { fetchBeacon } from '../../engine/lib-js/drand.js';
import { sigmaFor } from '../scripts/open.js';
import { readFileSync } from 'node:fs';
import { CHAIN, RPC, VAULT_ABI, checkContracts, eventsOf, setupOf, stateOf } from './web/shared.js';

const [setupTx] = process.argv.slice(2);
if (!setupTx || !process.env.PRIVATE_KEY) { console.error('usage: PRIVATE_KEY=... node trial/finish.js <setup tx hash>'); process.exit(2); }
const read = new JsonRpcProvider(process.env.RPC || RPC, CHAIN, { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 5 });
const signer = new NonceManager(new Wallet(process.env.PRIVATE_KEY, read));
const setup = await setupOf(read, setupTx);
if (!setup) { console.error('that transaction is not on the chain (yet)'); process.exit(2); }
// send nothing to contracts that are not this trial's
const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const [template, helper] = [json('../out/SealedRoyalty.sol/SealedRoyalty.json'), json('out/TrialSetup.sol/TrialSetup.json')];
const artifact = { bytecode: template.bytecode.object, deployedBytecode: template.deployedBytecode.object,
  immutableReferences: template.deployedBytecode.immutableReferences, setupBytecode: helper.bytecode.object };
const checks = await checkContracts(read, { ...setup, standInToken: setup.token, transactions: { setup: setupTx } }, artifact);
if (checks.some(c => !c.ok)) { console.error('not a SealedRoyalty trial: nothing sent'); process.exit(1); }
const vault = new Contract(setup.vault, VAULT_ABI, signer);
let state = await stateOf(read, setup);
const now = async () => (await read.getBlock('latest')).timestamp;

if (state.voted && !state.opened && await now() >= state.openFrom && await now() < state.openUntil) {
  const { ciphertext } = (await eventsOf(read, setup)).Voted.find(e => e.args.n === 1n && e.args.voter === setup.founder).args;
  await (await vault.open(1, setup.founder, ciphertext, sigmaFor(await fetchBeacon(state.drandRound), ciphertext))).wait();
  console.log('opened');
  state = await stateOf(read, setup);
}
if (state.started && !state.settled && await now() >= state.openUntil) {
  await (await vault.settle()).wait();
  console.log('settled');
} else if (state.settled) {
  console.log('already settled');
} else {
  const time = t => new Date(t * 1000).toLocaleString();
  console.log(!state.started ? 'the round has not started' : `nothing more to do yet: open from ${time(state.openFrom)}, settle from ${time(state.openUntil)}`);
}
read.destroy();

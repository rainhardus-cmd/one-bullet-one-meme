// Open the honest votes and settle a round without the page: anyone may.
//   PRIVATE_KEY=<a throwaway testnet key with a little tBNB> node crowd/finish.js <setup transaction hash>
import { Contract, JsonRpcProvider, NonceManager, Wallet } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { fetchBeacon } from '../../engine/lib-js/drand.js';
import { sigmaFor } from '../scripts/open.js';
import { CHAIN, RPC, VAULT_ABI } from '../trial/web/shared.js';
import { VOTERS, eventsOf, setupOf, stateOf } from './web/shared.js';

const [tx] = process.argv.slice(2);
if (!tx || !process.env.PRIVATE_KEY) { console.error('usage: PRIVATE_KEY=... node crowd/finish.js <setup tx hash>'); process.exit(2); }
const read = new JsonRpcProvider(process.env.RPC || RPC, CHAIN, { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 5 });
const setup = await setupOf(read, tx);
if (!setup) { console.error('that transaction is not on the chain (yet)'); process.exit(2); }
const vault = new Contract(setup.vault, VAULT_ABI, new NonceManager(new Wallet(process.env.PRIVATE_KEY, read)));
const state = await stateOf(read, setup), now = (await read.getBlock('latest')).timestamp;
if (state.settled) console.log('already settled');
else if (now >= state.openUntil) { await (await vault.settle()).wait(); console.log('settled'); }
else if (now >= state.openFrom + 3) {
  const [beacon, events] = await Promise.all([fetchBeacon(state.drandRound), eventsOf(read, setup)]);
  for (const [i, v] of state.voters.entries()) {
    if (!v.voted || v.opened || VOTERS[i].cheat) continue;
    const { ciphertext } = events.Voted.find(e => e.args.voter === v.address).args;
    await (await vault.open(1, v.address, ciphertext, sigmaFor(beacon, ciphertext))).wait();
    console.log(`opened ${VOTERS[i].name}`);
  }
}
else console.log(`too early: open from ${new Date(state.openFrom * 1000).toISOString()}, settle from ${new Date(state.openUntil * 1000).toISOString()}`);
read.destroy();

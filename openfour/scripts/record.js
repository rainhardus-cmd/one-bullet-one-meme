// Turns a finished public run of round.js into demo/round.json, which /vote/real.html checks against the chain.
//   KEY_FILE=... node scripts/record.js <run folder>/state.json      the key only gives the voters' addresses
import { readFileSync, writeFileSync } from 'node:fs';
import { Contract, JsonRpcProvider, Wallet, concat, keccak256 } from '../../engine/node_modules/ethers/lib.esm/index.js';

const state = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const master = readFileSync(process.env.KEY_FILE, 'utf8').trim();
const { abi } = JSON.parse(readFileSync(new URL('../out/SlowFuse.sol/SlowFuse.json', import.meta.url)));
const provider = new JsonRpcProvider(process.env.RPC || 'https://bsc-testnet-rpc.publicnode.com', 97, { staticNetwork: true, batchMaxCount: 10 });
const vault = new Contract(state.vault, abi, provider);
const n = 1;
const round = await vault.getRound(n);
const NOTES = { 'Sly, first wallet': 'Hoped to open only one of two', 'Sly, second wallet': 'Hoped to open only one of two', Copycat: 'Sent Ava’s ballot again as its own' };
const ballots = [];
for (const [i, [name, b]] of Object.entries(state.ballots).entries()) {
  const voter = new Wallet(keccak256(concat([master, new Uint8Array([i])]))).address;
  const tx = state.steps[`${name}: votes`].hash;
  const receipt = await provider.getTransactionReceipt(tx);
  const voted = receipt.logs.filter((l) => l.address === vault.target).map((l) => vault.interface.parseLog(l)).find((l) => l?.name === 'Voted');
  if (receipt.from !== voter || voted.args.voter !== voter) throw new Error(`${name}: not this voter`);
  ballots.push({ name, voter, weight: voted.args.weight.toString(), u: b.u.map(String), c: b.c, tx, note: NOTES[name] });
}
const shown = Object.entries(state.steps).filter(([name]) => !name.includes(': ')).map(([name, s]) => ({ name, hash: s.hash, gas: s.gas, time: s.time }))
  .sort((a, b) => a.time - b.time).map(({ time, ...s }) => s);
const date = new Date(Number(round.closeAt) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
writeFileSync(new URL('../demo/round.json', import.meta.url), JSON.stringify({ chainId: 97, vault: state.vault, token: state.token, n, date,
  drandRound: Number(round.drandRound), burned: state.burned, ballots, steps: shown }, null, 1) + '\n');
console.log('written', ballots.length, 'ballots');
process.exit(0);

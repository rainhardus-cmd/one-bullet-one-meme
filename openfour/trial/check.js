// Read only: check a finished trial from chain data. No wallet, no key.
//   node trial/check.js <setup transaction hash, or a record .json> [--json out.json]
// Exit code 0 only for verdict OK. RPC=<url> picks another node.
import { readFileSync, writeFileSync } from 'node:fs';
import { JsonRpcProvider } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { fetchBeacon } from '../../engine/lib-js/drand.js';
import { CHAIN, RPC, checkTrial } from './web/shared.js';

const [input, flag, out] = process.argv.slice(2);
if (!input) { console.error('usage: node trial/check.js <setup tx hash | record.json> [--json out.json]'); process.exit(2); }
const given = /^0x[0-9a-fA-F]{64}$/.test(input) ? null : JSON.parse(readFileSync(input, 'utf8'));
const setupTx = given ? given.transactions.setup : input;
const compiled = JSON.parse(readFileSync(new URL('../out/SealedRoyalty.sol/SealedRoyalty.json', import.meta.url), 'utf8'));
const helper = JSON.parse(readFileSync(new URL('out/TrialSetup.sol/TrialSetup.json', import.meta.url), 'utf8'));
const artifact = { bytecode: compiled.bytecode.object, deployedBytecode: compiled.deployedBytecode.object,
  immutableReferences: compiled.deployedBytecode.immutableReferences, setupBytecode: helper.bytecode.object };
const read = new JsonRpcProvider(process.env.RPC || RPC, CHAIN, { staticNetwork: true, batchMaxCount: 5 });
if (BigInt(await read.send('eth_chainId', [])) !== BigInt(CHAIN)) { console.error('that node is not chain 97'); process.exit(2); }
let { verdict, checks, record } = await checkTrial(read, setupTx, artifact, fetchBeacon);
if (given) {
  // everything the file claims must be what the chain says; the file may say less, for example before unlock
  const claims = (a, b) => (a && typeof a === 'object' ? Object.keys(a).every(k => claims(a[k], b?.[k])) : a === b);
  const { note, verdict: claimed, ...facts } = given;
  checks.push({ name: 'the record file says what the chain says', ok: claims(facts, record) });
  if (!checks.at(-1).ok) verdict = 'MISMATCH';
}
for (const c of checks) console.log(`${c.ok ? 'ok      ' : c.ok === false ? 'MISMATCH' : 'NOT DONE'} ${c.name}`);
console.log(`verdict: ${verdict}`);
if (flag === '--json') writeFileSync(out, `${JSON.stringify({ ...record, verdict }, null, 1)}\n`);
read.destroy();
process.exitCode = verdict === 'OK' ? 0 : 1;

// Read only: check a finished round from chain data. No wallet, no key.
//   node crowd/check.js <setup transaction hash> [--json out.json]
// Exit code 0 only for verdict OK. RPC=<url> picks another node.
import { readFileSync, writeFileSync } from 'node:fs';
import { JsonRpcProvider } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { fetchBeacon } from '../../engine/lib-js/drand.js';
import { CHAIN, RPC } from '../trial/web/shared.js';
import { checkRound } from './web/shared.js';

const [tx, flag, out] = process.argv.slice(2);
if (!/^0x[0-9a-fA-F]{64}$/.test(tx ?? '')) { console.error('usage: node crowd/check.js <setup tx hash> [--json out.json]'); process.exit(2); }
const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const [template, helper] = [json('../out/SealedRoyalty.sol/SealedRoyalty.json'), json('../trial/out/CrowdSetup.sol/CrowdSetup.json')];
const artifact = { deployedBytecode: template.deployedBytecode.object, immutableReferences: template.deployedBytecode.immutableReferences, setupBytecode: helper.bytecode.object };
const read = new JsonRpcProvider(process.env.RPC || RPC, CHAIN, { staticNetwork: true, batchMaxCount: 5 });
const { verdict, checks, record } = await checkRound(read, tx, artifact, fetchBeacon);
for (const c of checks) console.log(`${c.ok ? 'ok      ' : c.ok === false ? 'MISMATCH' : 'NOT DONE'} ${c.name}`);
console.log(`verdict: ${verdict}`);
if (flag === '--json') writeFileSync(out, `${JSON.stringify({ ...record, verdict }, null, 1)}\n`);
read.destroy();
process.exitCode = verdict === 'OK' ? 0 : 1;

#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { JsonRpcProvider } from 'ethers';
import { fetchBeacon, publishable, verify } from '../lib-js/index.js';

const usage = `usage: verify.js <chainId> <engine> <roundId> --rpc URL
  --match               the number given is a match id: check the whole match
  --claim file.json     compare a published result (made with --save) with the chain, in full
  --save file.json      write the result in the form --claim takes
  --local-mock          accept the mock VRF of a local demo chain (31337 only)
  --beacons file.json   recorded drand signatures {round: signature} instead of the network
  --rules address       fail unless the match uses this rules contract
  --json                print the full report
exit code: 0 OK, 1 MISMATCH, 2 NOT READY, 3 could not check, 4 OK, BUT (something is unproven)`;

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    rpc: { type: 'string' }, claim: { type: 'string' }, beacons: { type: 'string' },
    rules: { type: 'string' }, match: { type: 'boolean' }, json: { type: 'boolean' }, save: { type: 'string' }, 'local-mock': { type: 'boolean' },
  } });
  const [chainId, engine, roundId] = positionals;
  if (!values.rpc || !roundId) { console.error(usage); process.exit(3); }
  const read = async file => JSON.parse(await readFile(file, 'utf8'));
  let beacons = fetchBeacon;
  if (values.beacons) {
    const recorded = await read(values.beacons);
    beacons = async round => {
      if (!recorded[round]) throw new Error(`no recorded beacon for round ${round}`);
      return recorded[round];
    };
  }
  const log = console.log;
  console.log = () => {}; // drand libraries print on their own
  const report = await verify({
    provider: new JsonRpcProvider(values.rpc), chainId: BigInt(chainId), engine, [values.match ? 'matchId' : 'roundId']: BigInt(roundId),
    claim: values.claim ? await read(values.claim) : undefined, expectRules: values.rules, beacons,
    allowLocal: values['local-mock'],
  });
  console.log = log;
  if (values.save) await writeFile(values.save, JSON.stringify(publishable(report), null, 1));
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const w of report.warnings) console.log(`warning: ${w}`);
    for (const r of report.rounds) {
      const spoiled = (r.envelopes ?? []).filter(e => e.spoiled).length;
      console.log(`round ${r.roundId} (${r.status}): envelopes per side ${r.counts.join('/')}, spoiled ${spoiled}` +
        (r.tally ? `, tally ${r.tally.join(',')}` : ''));
      if (r.detail?.hp) console.log(`  spin ${r.detail.start}, hp left ${r.detail.hp.left} right ${r.detail.hp.right}`);
      if (r.detail && 'winner' in r.detail) console.log(`  winning option ${r.detail.winner}`);
    }
    if (report.match) console.log(`match: ${report.match.winner} (${report.match.hp.left} - ${report.match.hp.right})`);
    console.log(`VERDICT: ${report.verdict}${report.reason ? ` - ${report.reason}` : ''}`);
  }
  process.exit({ OK: 0, MISMATCH: 1, 'NOT READY': 2, 'OK, BUT': 4 }[report.verdict]);
} catch (err) {
  console.error(`could not check: ${err.shortMessage ?? err.message}`);
  process.exit(3);
}

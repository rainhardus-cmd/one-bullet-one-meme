// Gas and BNB per round on a local chain, for 10, 100 and 500 envelopes.
// Ciphertexts are random bytes of the real size: the contract does not look inside.
import { writeFileSync, mkdirSync } from 'node:fs';
import { Contract, Wallet, ZeroHash, concat, getBytes, keccak256, parseEther, toUtf8Bytes } from 'ethers';
import { ENGINE_ABI, ENVELOPE_TYPES, domain, drawRound, roundAtOrAfter, submitBatches, voterTree } from '../lib-js/index.js';
import { startChain, deploy, artifact } from './local.js';

// Chainlink's testnet wrapper, estimateRequestPriceNative(100000, 1, price), read 2026-12-28.
const VRF_FEE = { '0.05': 16664800000000n, 1: 333296000000000n };
const PRICE = { '0.05': 50_000_000n, 1: 1_000_000_000n };
const GWEI = PRICE[1];

const chain = await startChain(Math.floor(Date.now() / 1000));
const operator = await chain.signer(0);
const wrapper = await deploy(operator, 'MockVRFWrapper');
const engine = await deploy(operator, 'SealDrawEngine', [await wrapper.getAddress()]);
const rules = await deploy(operator, 'DuelRules');
const address = await engine.getAddress();
const c = new Contract(address, ENGINE_ABI, operator);
const deployGas = {};
for (const [name, contract] of [['SealDrawEngine', engine], ['DuelRules', rules]]) {
  deployGas[name] = (await contract.deploymentTransaction().wait()).gasUsed;
}

const out = [];
let matchId = 0, roundId = 0;
for (const listed of [false, true]) {
  for (const n of [10, 100, 500]) {
    const keys = Array.from({ length: n }, (_, i) => new Wallet(keccak256(toUtf8Bytes(`gas-${i}`))));
    const tree = listed ? voterTree(keys.map((k, i) => [k.address, i % 2])) : null;
    const t = await chain.now();
    const schedule = [{ openAt: t, closeAt: t + 3000, drandRound: roundAtOrAfter(t + 3300) }];
    const opened = await (await c.openMatch(await rules.getAddress(), tree?.root ?? ZeroHash, 3n * GWEI, schedule, { value: parseEther('0.01') })).wait();
    matchId++; roundId++;
    const envelopes = [];
    for (const [i, key] of keys.entries()) {
      const ciphertext = getBytes(concat([0, 1, 2, 3, 4].map(k => keccak256(toUtf8Bytes(`${n}-${i}-${k}`)))));
      const signature = await key.signTypedData(domain(31337, address), ENVELOPE_TYPES,
        { roundId, side: i % 2, ciphertextHash: keccak256(ciphertext) });
      envelopes.push({ voter: key.address, side: i % 2, ciphertext, signature, proof: tree ? tree.proof(key.address, i % 2) : [] });
    }
    const receipts = await submitBatches({ signer: operator, engine: address, roundId, envelopes });
    await chain.warpTo(schedule[0].closeAt);
    const requestId = await wrapper.nextId();
    const draw = await drawRound({ signer: operator, engine: address, roundId, gasPrice: GWEI });
    await (await wrapper.fulfill(requestId, 1n, { gasLimit: 300_000 })).wait();
    const submit = receipts.reduce((a, r) => a + r.gasUsed, 0n);
    // openMatch, submissions and draw are paid as gas; the callback is inside the VRF fee
    const gas = opened.gasUsed + submit + draw.gasUsed;
    const bnb = price => Number(gas * PRICE[price] + VRF_FEE[price]) / 1e18;
    out.push({ voterList: listed, envelopes: n, batches: receipts.length, openGas: Number(opened.gasUsed), submitGas: Number(submit),
      gasPerEnvelope: Number(submit / BigInt(n)), drawGas: Number(draw.gasUsed), 'BNB@0.05gwei': bnb('0.05').toFixed(6), 'BNB@1gwei': bnb('1').toFixed(5) });
  }
}
console.table(out);

// three rounds: a window each (three draws) against one shared window (one draw)
const matchGas = [];
for (const shared of [false, true]) {
  const t = await chain.now();
  const schedule = [0, 1, 2].map(i => {
    const openAt = shared ? t : t + 1000 * i;
    const closeAt = openAt + 1000;
    return { openAt, closeAt, drandRound: roundAtOrAfter(closeAt + 300) };
  });
  const opened = await (await c.openMatch(await rules.getAddress(), ZeroHash, 3n * GWEI, schedule, { value: parseEther('0.05') })).wait();
  let draws = 0, drawGas = 0n;
  for (let i = 0; i < (shared ? 1 : 3); i++) {
    await chain.warpTo(schedule[i].closeAt);
    const requestId = await wrapper.nextId();
    drawGas += (await drawRound({ signer: operator, engine: address, roundId: roundId + 1 + i, gasPrice: GWEI })).gasUsed;
    await (await wrapper.fulfill(requestId, 1n, { gasLimit: 300_000 })).wait();
    draws++;
  }
  roundId += 3;
  const gas = opened.gasUsed + drawGas;
  const bnb = price => (Number(gas * PRICE[price] + BigInt(draws) * VRF_FEE[price]) / 1e18);
  matchGas.push({ window: shared ? 'one shared' : 'one per round', openGas: Number(opened.gasUsed), draws, drawGas: Number(drawGas),
    'BNB@0.05gwei without envelopes': bnb('0.05').toFixed(6), 'BNB@1gwei without envelopes': bnb('1').toFixed(5) });
}
console.table(matchGas);
const size = name => (artifact(name).deployedBytecode.object.length - 2) / 2;
for (const name of ['SealDrawEngine', 'DuelRules', 'VoteRules']) console.log(`${name}: ${size(name)} bytes runtime`);
console.log('deploy gas', Object.fromEntries(Object.entries(deployGas).map(([k, v]) => [k, Number(v)])));
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/gas.json', import.meta.url), JSON.stringify(out, null, 1));
chain.stop();
process.exit(0);

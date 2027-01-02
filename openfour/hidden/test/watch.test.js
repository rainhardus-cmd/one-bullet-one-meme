// scripts/watch.js against real ballots on a local chain: the ones of test/proofs.json, with Semaphore's own verifier.
// Only the token, the pool and drand's key are stand-ins. Needs anvil, and `forge build` before.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { AbiCoder, Contract, ContractFactory, JsonRpcProvider, NonceManager, Wallet, parseEther } from 'ethers';
import { hashToPoint } from '../lib/seal.js';

const PORT = 8571, RPC = `http://127.0.0.1:${PORT}`;
const here = (name) => new URL(name, import.meta.url);
const json = (name) => JSON.parse(readFileSync(here(name)));
const proofs = json('proofs.json'), { testKey, testSecret } = json('seal.json');
// anvil's public test keys: the one that sets up and lies, and an honest stranger
const [LIAR, STRANGER] = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'];
let anvil, provider, vault, signature, counted;

const artifact = (file, name = file) => json(`../out/${file}.sol/${name}.json`);
before(async () => {
  anvil = spawn('anvil', ['--port', PORT, '--timestamp', '1799990000', '--silent', '--gas-limit', '60000000'], { stdio: 'inherit' });
  provider = new JsonRpcProvider(RPC, 31337, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 20 });
  while (!await fetch(RPC).catch(() => null)) await new Promise((done) => setTimeout(done, 50));
  const signer = new NonceManager(new Wallet(LIAR, provider)), libs = {};
  const deploy = async (file, name = file, args = []) => {
    const { abi, bytecode } = artifact(file, name);
    let code = bytecode.object;
    for (const all of Object.values(bytecode.linkReferences)) for (const [lib, places] of Object.entries(all)) for (const { start } of places)
      code = code.slice(0, 2 + 2 * start) + libs[lib].slice(2).toLowerCase() + code.slice(42 + 2 * start);
    const contract = await new ContractFactory(abi, code, signer).deploy(...args);
    await contract.waitForDeployment();
    libs[name] = contract.target;
    return contract;
  };
  await provider.send('anvil_setCode', ['0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93', readFileSync(here('poseidon.hex'), 'utf8').trim()]);
  await deploy('Seal');
  const verifier = await deploy('SemaphoreVerifier'), pool = await deploy('Mocks', 'MockPancake'), token = await deploy('Mocks', 'MockToken');
  const template = await deploy('SlowFuse', 'SlowFuse', [pool.target, verifier.target, testKey]);
  await provider.send('anvil_setCode', [proofs.vault, `0x363d3d373d3d3d363d73${template.target.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`]);
  vault = new Contract(proofs.vault, artifact('SlowFuse').abi, signer);
  const done = async (tx) => (await tx).wait();
  await done(vault.initialize(token.target, await pool.WETH(), '0x0000000000000000000000000000000000000000', [], AbiCoder.defaultAbiCoder().encode(['address', 'uint32', 'uint16', 'uint16', 'address', 'uint16'], [STRANGER_ADDRESS, 86400, 100, 100, STRANGER_ADDRESS, 0])));
  await done(token.mint(await signer.getAddress(), parseEther('1000000')));
  await done(token.approve(vault.target, parseEther('1000000')));
  await done(vault.join(proofs.commitments));
  await done(signer.sendTransaction({ to: vault.target, value: parseEther('1') }));
  await provider.send('evm_setNextBlockTimestamp', [1_800_000_000]);
  await done(vault.startRound());
  const { freezeAt, openFrom, drandRound } = await vault.getRound(1);
  await provider.send('evm_setNextBlockTimestamp', [Number(freezeAt)]);
  for (let i = 0; i < 5; i++) {
    const b = proofs.ballots.slice(i * 15, i * 15 + 15);
    await done(vault.vote(1, b.slice(0, 4), b[4], b[5], [[b[7], b[8]], [[b[9], b[10]], [b[11], b[12]]], [b[13], b[14]]]));
  }
  await provider.send('evm_setNextBlockTimestamp', [Number(openFrom)]);
  await provider.send('anvil_mine', ['0x1']);
  const s = hashToPoint(drandRound).multiply(BigInt(testSecret)).toAffine();
  signature = [s.x, s.y];
});
after(() => { provider.destroy(); anvil.kill(); });

const STRANGER_ADDRESS = new Wallet(STRANGER).address;
const pack = (options) => [`0x${options.reduce((w, o, i) => w | BigInt(o) << BigInt(2 * i), 0n).toString(16).padStart(64, '0')}`];
const claim = async (options) => (await vault.lightAndClaim(1, signature, pack(options), { value: await vault.bond() })).wait();
const keyFile = here('../cache/watch-test.key').pathname;

/** As a stranger runs it: another process, which knows a node and the vault's address and nothing else. */
async function watch(env = {}) {
  const child = spawn('node', [here('../scripts/watch.js').pathname, proofs.vault], { env: { PATH: process.env.PATH, RPC, ONCE: '1', ...env } });
  let out = '';
  child.stdout.on('data', (x) => (out += x)); child.stderr.on('data', (x) => (out += x));
  const code = await new Promise((done) => child.on('close', done));
  return { code, out };
}

test('it says so when there is nothing to check yet', async () => {
  const { code, out } = await watch();
  assert.equal(code, 0, out);
  assert.match(out, /no count yet/);
});

test('it sees one wrong ballot of five, and without a key it only says so', async () => {
  const lie = [...proofs.options];
  lie[3] = (lie[3] + 1) % 4;
  await claim(lie);
  const { code, out } = await watch();
  assert.equal(code, 1, out);
  assert.match(out, /is WRONG/);
  assert.match(out, /ballot 4 says "keep"/);
  assert.notEqual((await vault.getClaim(1)).by, '0x0000000000000000000000000000000000000000');
});

test('with a key it has the vault open that ballot, and half of the bond is its own', async () => {
  writeFileSync(keyFile, STRANGER);
  const [had, bond] = [await provider.getBalance(STRANGER_ADDRESS), (await vault.getClaim(1)).bond];
  const { code, out } = await watch({ KEY_FILE: keyFile });
  rmSync(keyFile);
  assert.equal(code, 0, out);
  const hash = out.match(/caught: (0x\w{64})/)?.[1];
  assert.ok(hash, out);
  const receipt = await provider.getTransactionReceipt(hash);
  assert.equal(receipt.from, STRANGER_ADDRESS);
  assert.equal(await provider.getBalance(STRANGER_ADDRESS) - had, bond / 2n - receipt.gasUsed * receipt.gasPrice);
  assert.equal((await vault.getClaim(1)).by, '0x0000000000000000000000000000000000000000');
});

test('it leaves the right count alone', async () => {
  counted = await provider.send('evm_snapshot', []); // before anybody counts again
  await (await vault.claim(1, pack(proofs.options), { value: await vault.bond() })).wait();
  const { code, out } = await watch();
  assert.equal(code, 0, out);
  assert.match(out, /is right/);
  assert.match(out, /1 keep, 1 buy and burn, 1 holders, 2 community/);
});

test('with COUNT=1 a stranger ends a round alone: key, count, result', async () => {
  writeFileSync(keyFile, STRANGER);
  const child = spawn('node', [here('../scripts/watch.js').pathname, proofs.vault], { env: { PATH: process.env.PATH, RPC, KEY_FILE: keyFile, COUNT: '1' } });
  let out = '';
  child.stdout.on('data', (x) => (out += x)); child.stderr.on('data', (x) => (out += x));
  try {
    const until = async (ok) => { for (const end = Date.now() + 20_000; !await ok();) { if (Date.now() > end) throw new Error(out); await new Promise((done) => setTimeout(done, 100)); } };
    await until(() => /is right/.test(out));
    assert.equal((await vault.getRound(1)).settled, false); // not before the window is over
    await provider.send('evm_revert', [counted]); // and once more from where nobody has counted
    await until(() => /counted 5 ballots/.test(out));
    assert.equal((await vault.getClaim(1)).by, STRANGER_ADDRESS);
    assert.deepEqual((await vault.getClaim(1)).count.map(Number), [1, 1, 1, 2]);
    await provider.send('evm_increaseTime', [Number(await vault.window())]);
    await provider.send('anvil_mine', ['0x1']);
    await until(() => /settled: 0x/.test(out)); // it says so after the chain does
    assert.equal((await vault.getRound(1)).settled, true);
  } finally { child.kill(); rmSync(keyFile); }
});

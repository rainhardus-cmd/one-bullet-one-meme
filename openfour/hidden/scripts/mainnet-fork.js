// Slow Fuse inside OpenFour as it runs on BNB Chain today, on a local copy of it. Nothing is sent to a public network.
//   npm run verify:mainnet-fork      (needs foundry for `forge build` and anvil, and takes about two minutes)
// The copy starts about 25 minutes in the past, so drand's keys for its "future" exist already and real ones open the ballots.
// OpenFour's Registry, Core, Tools, "Royalty" preset, ForwardVault and PancakeSwap are the deployed contracts, found from the one
// Registry address in OpenFour's documentation. We change one thing in them: a new token needs a signature from four.meme's server,
// so in the copy, and only there, our own test key takes that server's place. For the one check of our validator we also act as the
// owner of OpenFour's Registry, to register a preset of our own in the copy.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const { AbiCoder, Contract, ContractFactory, Interface, JsonRpcProvider, NonceManager, Wallet, ZeroAddress, ZeroHash, concat, dataSlice, formatEther, getAddress, getBytes, keccak256, parseEther, solidityPacked, toBeHex, toUtf8Bytes, zeroPadValue } = await import('ethers');
import { EVMNET, fetchSignature } from '../lib/seal.js';
import { ballot, seat } from '../lib/seat.js';

const REMOTE = process.env.RPC ?? 'https://bsc-rpc.publicnode.com', PORT = process.env.PORT ?? '8597';
const REGISTRY = '0x912CEf0C3aE9Ab6eB3Ec87cab69371cFb317Ab94'; // openfour-docs, docs/integration-guide.md
const FORWARD_VAULT = '0xD3917AA849ec5122a4C0D48e054fa3B5514C47e4'; // openfour-docs, docs/mechanisms/unverified-royalty.md
const ROYALTY = 1778027615723n; // the preset "Royalty"
const ROUTER = '0x10ED43C718714eb63d5aA57B78B54704E256024E'; // PancakeSwap V2
const TYPE = keccak256(toUtf8Bytes('SafuSkill.ForwardVault.v1'));
const coder = AbiCoder.defaultAbiCoder(), done = [];
const say = (text) => { done.push(text); console.log('ok', text); };

const remote = new JsonRpcProvider(REMOTE, 56, { staticNetwork: true });
const block = Number(process.env.BLOCK ?? await remote.getBlockNumber() - 3400);
const url = `http://127.0.0.1:${PORT}`;
const anvil = spawn('anvil', ['--port', PORT, '--fork-url', REMOTE, '--fork-block-number', String(block), '--chain-id', '56', '--hardfork', 'prague', '--gas-price', '100000000', '--block-base-fee-per-gas', '0', '--retries', '10', '--silent'], { stdio: 'inherit' });
process.on('exit', () => anvil.kill());
const provider = new JsonRpcProvider(url, 56, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 50 });
for (let i = 0; ; i++) { try { await provider.getBlockNumber(); break; } catch (error) { if (i > 150) throw error; await new Promise((r) => setTimeout(r, 200)); } }
const now = async () => (await provider.getBlock('latest')).timestamp;
const jump = async (to) => { if (to > await now()) { await provider.send('evm_setNextBlockTimestamp', [Number(to)]); await provider.send('evm_mine', []); } };
const wallet = async (ether) => { const w = Wallet.createRandom().connect(provider); await provider.send('anvil_setBalance', [w.address, toBeHex(parseEther(ether))]); return new NonceManager(w); };
const creator = await wallet('1000'), liar = await wallet('10'), watcher = await wallet('10');
const [me, community, payee] = [await creator.getAddress(), Wallet.createRandom().address, Wallet.createRandom().address];
async function mined(tx) {
  const { hash } = await tx;
  // Until the copy has mined it, it asks the public node for this receipt, and that one refuses.
  for (let i = 0; i < 600; i++) {
    const receipt = await provider.getTransactionReceipt(hash).catch(() => null);
    if (receipt) { assert.equal(receipt.status, 1, `refused: ${hash}`); return receipt; }
    await new Promise((next) => setTimeout(next, 50));
  }
  throw new Error(`not mined: ${hash}`);
}
console.log(`local copy of BNB Chain at block ${block}, ${new Date(await now() * 1000).toISOString()}`);

// ---------------------------------------------------------------- OpenFour, as deployed
const field = 'tuple(string name,string abiType,uint8 decimals,bool optional,string title,string defaultValue,string hint,string minValue,string maxValue)';
const schema = `tuple(string kind,uint8 version,${field}[] params)`;
const registry = new Contract(REGISTRY, ['function openFourCore() view returns (address)', 'function openFourTool() view returns (address)', 'function taxVaultRegistry() view returns (address)', 'function isPresetCreateEnabled(uint256) view returns (bool)'], provider);
const core = new Contract(await registry.openFourCore(), ['function signer() view returns (address)', 'function wrappedNative() view returns (address)', 'function createToken(bytes,bytes) payable returns (address)',
  'function buyByBudget(address,uint256,uint256,uint256,bytes) payable', 'function tokens(address) view returns (uint32,address,uint256,address,string,string,uint256,uint256,uint256,address,address vault)'], creator);
const tools = new Contract(await registry.openFourTool(), [`function getPresetEncodeSchemas(uint256) view returns (${schema},${schema},${schema},${schema},${schema},${schema})`], provider);
const WBNB = await core.wrappedNative();
assert(await registry.isPresetCreateEnabled(ROYALTY), 'the preset is closed');
const signerWas = await core.signer();
// where it is kept: of the places that signer() reads, the one that holds it
const { accessList } = await provider.send('eth_createAccessList', [{ to: core.target, data: core.interface.encodeFunctionData('signer') }, 'latest']);
let slot = null;
for (const { address, storageKeys } of accessList) for (const key of storageKeys)
  if (getAddress(address) === core.target && BigInt(await provider.getStorage(address, key)) === BigInt(signerWas)) slot = key;
assert(slot !== null, 'the signer is kept somewhere else now');
await provider.send('anvil_setStorageAt', [core.target, slot, zeroPadValue(me, 32)]);
assert.equal(await core.signer(), me);
say(`OpenFour Core ${core.target}, found from the Registry; its create signer ${signerWas} is replaced in this copy`);

// ---------------------------------------------------------------- and the testnet that our live vote runs on
const testnet = new JsonRpcProvider(process.env.TESTNET_RPC ?? 'https://bsc-testnet-rpc.publicnode.com', 97, { staticNetwork: true });
const LOGIC = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', BEACON = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50'; // EIP-1967
const behind = async (at, slot, place) => getAddress(dataSlice(await at.getStorage(place, slot), 12));
const implementation = async (at, place) => getAddress(dataSlice(await at.call({ to: await behind(at, BEACON, place), data: '0x5c60da1b' }), 12));
// [OpenFour's own, from developer/fork-deploy/source/bsctestnet.json of openfour-docs; ours, made with that kit]
const SETS = { Registry: ['0xE5014c0616e528B0ABF7CC120A58032c1FbE7060', '0xf97904d6039E8a42b20Aac7C9d7631E671717A5a'], Core: ['0xd6DAC7815A3B007822E0829bcDB3f193041285Db', '0x833d00f88e880eb4fef528034e3609C6Ff7b1423'],
  FeeRouter: ['0x5BEA99298A6E731897ef2516EafC1f0289e0cc87', '0x8dC7695E33cAEceFA409493A0Ed05c302FAf815F'] };
for (const [name, [official, ours]] of Object.entries(SETS)) assert.equal(await behind(testnet, LOGIC, ours), await behind(testnet, LOGIC, official), name);
const LIVE_TOKEN = '0x7d88EF672CD26151cB67FE963648bdbd2D902f19', LIVE_VAULT = '0x435057315A46d790e7b6485f93B50b4D7A5Ac888';
const liveForward = await new Contract(LIVE_TOKEN, ['function founder() view returns (address)'], testnet).founder();
assert.equal(await new Contract(liveForward, ['function clonedVault() view returns (address)'], testnet).clonedVault(), LIVE_VAULT);
const testnetForward = keccak256(await testnet.getCode(await implementation(testnet, liveForward)));
say("the live vote's Registry, Core and FeeRouter on testnet run the code at OpenFour's own testnet addresses");

// ---------------------------------------------------------------- our template
const artifact = (name) => JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url)));
const made = {};
for (const [name, args] of [['Seal', []], ['SemaphoreVerifier', []], ['SlowFuse', null]]) {
  const { abi, bytecode } = artifact(name);
  let code = bytecode.object;
  for (const file of Object.values(bytecode.linkReferences)) for (const [lib, places] of Object.entries(file)) for (const { start } of places)
    code = code.slice(0, 2 + 2 * start) + made[lib].slice(2).toLowerCase() + code.slice(42 + 2 * start);
  const contract = await new ContractFactory(abi, code, creator).deploy(...(args ?? [ROUTER, made.SemaphoreVerifier, EVMNET.key]));
  made[name] = getAddress((await mined(contract.deploymentTransaction())).contractAddress);
}
// What four.meme's page does: read the fields of the pasted template, and encode the answers.
const template = new Contract(made.SlowFuse, artifact('SlowFuse').abi, creator);
const answers = { community, votePeriod: 180, seats: 199, maxSeats: 16, creator: payee, creatorBps: 2500 };
const fields = (await template.moduleEncodeSchema()).params;
const initData = coder.encode(fields.map((f) => f.abiType), fields.map((f) => answers[f.name]));
// A tenth goes straight to the holders. A token without such a share refuses money for its holders later (TaxToken, "holder rewards
// disabled"), and then a vote for "holders" would leave the pot where it is.
const form = { founder: me, buyFeeRate: 300, sellFeeRate: 300, rateFounder: 90, rateHolder: 10, rateBurn: 0, rateLiquidity: 0, minShare: parseEther('10000'), taxVaultTypeId: TYPE,
  taxVaultInitParams: coder.encode(['tuple(address,bytes)'], [[made.SlowFuse, initData]]) };
const schemas = await tools.getPresetEncodeSchemas(ROYALTY);
const RAISE = parseEther('18'); // as on four.meme
/** The two arguments of createToken: the filled form, and the signature that four.meme's server would give. */
async function order(form, preset, requestId) {
  const encoded = schemas.map(({ params }) => params.length ? coder.encode([`tuple(${params.map((f) => f.abiType).join(',')})`], [params.map((f) => form[f.name])]) : '0x');
  const args = coder.encode(['tuple(uint256,uint256,uint256,uint256,uint256,bool,address,tuple(string,string,string,uint256,uint256,uint256,address,bytes32,bytes,bytes,bytes,bytes,bytes,bytes))'],
    [[requestId, preset, await now() + 3600, 0n, 0n, false, ZeroAddress, ['Slow Fuse Test', 'FUSE', '', parseEther('1000000000'), parseEther('800000000'), RAISE, WBNB, ZeroHash, ...encoded]]]);
  const signature = await creator.signer.signMessage(getBytes(keccak256(solidityPacked(['string', 'uint256', 'address', 'bytes32'], ['createOpenFourToken', 56, me, keccak256(args)]))));
  return [args, signature];
}
const first = await order(form, ROYALTY, 1n);
const TOKEN = await core.createToken.staticCall(...first);
await mined(core.createToken(...first));
const token = new Contract(TOKEN, ['function founder() view returns (address)', 'function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)', 'function tokenPhase() view returns (uint8)',
  'function canDispatchTax() view returns (bool)', 'function dispatchTax()', 'function approve(address,uint256) returns (bool)', 'function totalManualRewards() view returns (uint256)'], creator);
const forward = new Contract(await token.founder(), ['function clonedVault() view returns (address)', 'function template() view returns (address)', 'function authorWallet() view returns (address)'], provider);
const vault = new Contract(await forward.clonedVault(), artifact('SlowFuse').abi, creator);
assert.equal(await forward.template(), made.SlowFuse);
assert.equal(await vault.taxVaultToken(), TOKEN);
const inUse = await implementation(provider, forward.target);
say(`the preset "Royalty" makes a token, and OpenFour's ForwardVault (code at ${inUse}${inUse === FORWARD_VAULT ? '' : `; the documentation still names ${FORWARD_VAULT}`}) clones and binds our vault`);
assert.equal(keccak256(await provider.getCode(inUse)), testnetForward, 'testnet and mainnet differ');
say('that ForwardVault is byte for byte the one that pays the live vote on testnet');

// ---------------------------------------------------------------- a preset of its own, with our validator
// OpenFour would have to register it. Here, and only in the copy, we act as the owner of its Registry for one call.
const presetField = 'tuple(uint256 id,string name,string description,string version,bool active,bool createEnabled,address validator,bytes32 tokenModuleId,bytes32 vaultModuleId,bytes32 curveModuleId,bytes32 tradeModuleId,bytes32 migrateModuleId,bytes32 tokenImplId,bytes32 customDataId,address author)';
const presets = new Contract(REGISTRY, [`function getPreset(uint256) view returns (${presetField})`, `function upsertPreset(${presetField})`, 'function owner() view returns (address)'], provider);
const royalty = (await presets.getPreset(ROYALTY)).toObject(), owner = await presets.owner(), OURS = 20270102n; // a free number
assert.equal((await presets.getPreset(OURS)).validator, ZeroAddress);
const check = artifact('SlowFuseValidator');
const validator = (await mined((await new ContractFactory(check.abi, check.bytecode.object, creator).deploy(royalty.validator, made.SlowFuse, WBNB)).deploymentTransaction())).contractAddress;
await provider.send('anvil_impersonateAccount', [owner]);
await provider.send('anvil_setBalance', [owner, toBeHex(parseEther('1'))]);
await mined(presets.connect(await provider.getSigner(owner)).upsertPreset({ ...royalty, id: OURS, name: 'Slow Fuse Royalty', validator }));
// real Safes, from the factory that is deployed on BNB Chain: one that two of three keys open, and one that a single key opens
const safes = new Contract('0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67', ['function createProxyWithNonce(address,bytes,uint256) returns (address)'], creator), SAFE = '0x41675C099F32341bf84BFc5382aF534df5C7461a';
const setup = new Interface(['function setup(address[],uint256,address,bytes,address,address,uint256,address)']), keys = Array.from({ length: 3 }, () => Wallet.createRandom().address);
async function safe(needed) {
  const start = [SAFE, setup.encodeFunctionData('setup', [keys, needed, ZeroAddress, '0x', ZeroAddress, ZeroAddress, 0, ZeroAddress]), needed];
  const at = await safes.createProxyWithNonce.staticCall(...start);
  await mined(safes.createProxyWithNonce(...start));
  return at;
}
const shared = await safe(2), alone = await safe(1);
const settings = (change = {}, vote = {}) => ({ ...form, ...change, taxVaultInitParams: coder.encode(['tuple(address,bytes)'], [[made.SlowFuse,
  coder.encode(fields.map((f) => f.abiType), fields.map((f) => ({ community: shared, votePeriod: 86400, seats: 1000, maxSeats: 10, creator: payee, creatorBps: 2500, ...vote })[f.name]))]]) });
const good = await order(settings(), OURS, 2n);
const second = await core.createToken.staticCall(...good);
await mined(core.createToken(...good));
const secondForward = await new Contract(second, ['function founder() view returns (address)'], provider).founder();
const secondVault = new Contract(await new Contract(secondForward, ['function clonedVault() view returns (address)'], provider).clonedVault(), artifact('SlowFuse').abi, provider);
assert.deepEqual([await secondVault.community(), await secondVault.votePeriod(), await secondVault.seats()], [shared, 86400n, 1000n]);
for (const [bad, why] of [[settings({ rateFounder: 100, rateHolder: 0 }), 'holders need a share'], [settings({}, { community }), 'in one hand'], [settings({}, { community: alone }), 'in one hand'], [settings({}, { votePeriod: 3600 }), 'one to seven days'], [settings({}, { maxSeats: 21 }), 'at most 2%']]) {
  await assert.rejects(core.createToken.staticCall(...await order(bad, OURS, 3n)), (error) => String(error.reason ?? error.message).includes(why), why);
  await core.createToken.staticCall(...await order(bad, ROYALTY, 3n)); // today's preset lets every one of them through
}
say('with our validator in a preset of its own, OpenFour\'s Core makes a token with good settings, and refuses five bad ones that the preset "Royalty" lets through');

const wbnb = new Contract(WBNB, ['function deposit() payable', 'function approve(address,uint256)'], creator);
await mined(wbnb.deposit({ value: parseEther('60') }));
await mined(wbnb.approve(core.target, 2n ** 255n));
for (let i = 0; i < 8 && Number(await token.tokenPhase()) !== 3; i++) await mined(core.buyByBudget(TOKEN, parseEther('25'), 0, 0, '0x', { gasLimit: 12_000_000 }));
assert.equal(Number(await token.tokenPhase()), 3);
say('18 BNB are raised, and OpenFour moves the token to PancakeSwap');

// ---------------------------------------------------------------- a royalty from trades
const router = new Contract(ROUTER, ['function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256) payable', 'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)'], creator);
await mined(token.approve(ROUTER, 2n ** 255n));
await mined(token.approve(vault.target, 2n ** 255n));
for (let i = 0; i < 8; i++) {
  const had = await token.balanceOf(me);
  await mined(router.swapExactETHForTokensSupportingFeeOnTransferTokens(0, [WBNB, TOKEN], me, 2n ** 40n, { value: parseEther('3'), gasLimit: 5_000_000 }));
  await mined(router.swapExactTokensForETHSupportingFeeOnTransferTokens(await token.balanceOf(me) - had, 0, [TOKEN, WBNB], me, 2n ** 40n, { gasLimit: 5_000_000 }));
  if (await token.canDispatchTax()) await mined(token.dispatchTax({ gasLimit: 5_000_000 }));
}
const pot = await vault.pot(), paid = (await vault.queryFilter('Received', block)).map((e) => e.args);
assert(pot > 0n && paid.every((e) => e.sender === forward.target) && paid.reduce((sum, e) => sum + e.amount, 0n) === pot);
say(`trades on PancakeSwap pay ${formatEther(pot).slice(0, 7)} BNB of royalty into the vault, all of it through ForwardVault`);

// ---------------------------------------------------------------- the vote, once for each result
const mine = Array.from({ length: 16 }, () => seat());
await mined(vault.join(mine.map((s) => s.commitment)));
await mined(vault.startRound());
const r = await vault.getRound(1), commitments = [...await vault.commitments()];
assert(Number(r.openFrom) + 400 < Date.now() / 1000, 'this copy is too young: drand has no key for it yet');
await jump(Number(r.freezeAt));
const beaconKey = await fetchSignature(r.drandRound);
const files = { wasm: new URL('../lib/semaphore/12.wasm', import.meta.url).pathname, zkey: new URL('../lib/semaphore/12.zkey', import.meta.url).pathname };
const word = (options) => [toBeHex(options.reduce((sum, o, i) => sum | BigInt(o) << BigInt(2 * i), 0n), 32)];
const NAMES = ['keep', 'buy and burn', 'holders', 'community'], DEAD = '0x000000000000000000000000000000000000dEaD';
for (const [winner, name] of NAMES.entries()) {
  const snapshot = await provider.send('evm_snapshot', []);
  for (const s of [creator, liar, watcher]) s.reset();
  const options = mine.map((_, i) => (i < 7 ? winner : (winner + 1 + i % 3) % 4));
  const ballots = [];
  for (const [i, option] of options.entries()) {
    const b = await ballot({ mine: mine[i], option, commitments, drandRound: r.drandRound, where: { chainId: 56, vault: vault.target, n: 1 }, files });
    await mined(vault.vote(1, b.u, b.c, b.nullifier, [b.proof.a, b.proof.b, b.proof.c]));
    ballots.push(b);
  }
  await jump(Number(r.openFrom));
  const bond = await vault.bond();
  if (winner === 3) { // the last time somebody lies first, about one ballot
    const lie = word(options.map((o, i) => (i === 5 ? (o + 1) % 4 : o))), b = ballots[5];
    await mined(vault.connect(liar).lightAndClaim(1, beaconKey, lie, { value: bond }));
    const had = await provider.getBalance(await watcher.getAddress());
    const caught = await mined(vault.connect(watcher).refute(1, 5, b.u, b.c, b.nullifier, lie));
    assert.equal(await provider.getBalance(await watcher.getAddress()), had + bond / 2n - caught.gasUsed * caught.gasPrice);
    say(`a count with one wrong ballot is caught for ${Number(caught.gasUsed).toLocaleString('en')} gas; the liar loses ${formatEther(bond)} BNB, half of it to whoever caught it`);
    await mined(vault.connect(watcher).claim(1, word(options), { value: await vault.bond() }));
  } else await mined(vault.lightAndClaim(1, beaconKey, word(options), { value: bond }));
  await jump(Number((await vault.getClaim(1))[1]) + 180);
  const all = await vault.pot(), part = all / 4n, money = all - part, people = await provider.getBalance(community), had = await provider.getBalance(payee);
  const settled = (await mined(vault.settle())).logs.map((log) => { try { return vault.interface.parseLog(log); } catch { return null; } }).find((e) => e?.name === 'Settled').args;
  assert.equal(Number(settled.option), winner);
  assert.equal(await provider.getBalance(payee), had + part, "the creator's part");
  if (winner === 0) assert.equal(await vault.pot(), money);
  else assert(settled.done && settled.amount === money && await vault.pot() === 0n, `${name} did not get the pot`);
  let more = '';
  if (winner === 1) {
    const dead = await token.balanceOf(DEAD);
    await jump(await now() + 1801);
    await mined(vault.executeBurn({ gasLimit: 5_000_000 }));
    assert(await token.balanceOf(DEAD) > dead);
    more = ', and the first slice buys on PancakeSwap and burns';
  }
  if (winner === 2) { assert.equal(await token.totalManualRewards(), money); more = ', shared out by the token among its holders'; }
  if (winner === 3) assert.equal(await provider.getBalance(community), people + money);
  say(`16 sealed ballots, drand's real key, result "${name}"${winner ? `: ${formatEther(money).slice(0, 7)} BNB` : ': the pot stays'}${more}; ${formatEther(part).slice(0, 7)} BNB to the creator`);
  await provider.send('evm_revert', [snapshot]);
}
console.log(`\n${done.length} of ${done.length}. Slow Fuse works inside OpenFour as it is deployed on BNB Chain.`);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ block, registry: REGISTRY, core: core.target, done }, null, 1));
process.exit(0);

// The whole life of a four.meme token with this vault, played by a public BNB Chain node on the chain's own state of a few minutes ago.
// Nothing is sent: eth_simulateV1 works the transactions out and throws them away. No wallet, no key, no money, no fork on your computer.
// OpenFour's Registry, Core, "Royalty" preset and ForwardVault and PancakeSwap are the deployed contracts. Three things are ours to set,
// and only inside that answer: play money, our template's code, and the key that signs new tokens (four.meme's server has the real one).
import { AbiCoder, Interface, SigningKey, ZeroAddress, ZeroHash, computeAddress, getAddress, getCreateAddress, hashMessage, getBytes, keccak256, randomBytes, solidityPacked, toBeHex, toUtf8Bytes, zeroPadValue } from 'ethers';
import { EVMNET, fetchSignature } from './seal.js';
import { ballot, seat } from './seat.js';

// Free nodes that answer a page, can play blocks, and still have the state of ten minutes ago.
export const NODES = ['https://bsc-rpc.publicnode.com', 'https://bsc.rpc.sentio.xyz', 'https://api.zan.top/bsc-mainnet'];
export const REGISTRY = '0x912CEf0C3aE9Ab6eB3Ec87cab69371cFb317Ab94'; // openfour-docs, docs/integration-guide.md
const ROYALTY = 1778027615723n, ROUTER = '0x10ED43C718714eb63d5aA57B78B54704E256024E', DEAD = '0x000000000000000000000000000000000000dEaD';
const SIGNER_SLOT = toBeHex(0x191, 32); // where Core keeps its create signer. Checked below against signer()
const ether = (n) => BigInt(Math.round(n * 1000)) * 10n ** 15n;
const SEATS = 199, SEAT = (ether(1e9) + 198n) / 199n; // one seat is worth this many tokens
const coder = AbiCoder.defaultAbiCoder();
const REG = new Interface(['function openFourCore() view returns (address)', 'function isPresetCreateEnabled(uint256) view returns (bool)']);
const CORE = new Interface(['function signer() view returns (address)', 'function wrappedNative() view returns (address)', 'function createToken(bytes,bytes) payable returns (address)', 'function buyByBudget(address,uint256,uint256,uint256,bytes) payable']);
const TOKEN = new Interface(['function founder() view returns (address)', 'function balanceOf(address) view returns (uint256)', 'function tokenPhase() view returns (uint8)', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)', 'function symbol() view returns (string)', 'function totalManualRewards() view returns (uint256)']);
const FORWARD = new Interface(['function clonedVault() view returns (address)']);
const WRAPPED = new Interface(['function deposit() payable', 'function approve(address,uint256)']);
const SWAP = new Interface(['function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256) payable', 'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)']);
const BALANCE = new Interface(['function getEthBalance(address) view returns (uint256)']), MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';

export async function rpc(method, params, nodes = NODES) {
  let failure;
  for (const node of nodes) {
    try {
      const answer = await fetch(node, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(40_000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const { result, error } = await answer.json();
      if (error || result === undefined || result === null) throw new Error(error?.message ?? 'no answer');
      return result;
    } catch (error) { failure = new Error(`${new URL(node).host}: ${error.message}`); }
  }
  throw failure;
}

const account = () => { const key = new SigningKey(randomBytes(32)); return { key, address: computeAddress(key.publicKey) }; };
/** One call. `step` is the name by which its answer is found again, `fails` says that it has to be refused. */
const call = (from, to, io, name, args, more = {}) => ({ from, to, io, name, args, ...more });
const wire = ({ from, to, io, name, args, value, gas = 3_000_000, data }) => ({ from, ...(to && { to }), input: data ?? io.encodeFunctionData(name, args), gas: toBeHex(gas), ...(value && { value: toBeHex(value) }) });

/** code = lib/template.json: the compiler's output for Seal, SemaphoreVerifier and SlowFuse. */
export class Today {
  constructor(code, { name = 'My Coin', symbol = 'MINE', community = account().address, nodes = NODES } = {}) {
    Object.assign(this, { code, name, symbol, community, nodes, gas: 0 });
    this.maker = account(); this.liar = account(); this.watcher = account();
    this.creator = account().address; // gets the creator's part, and has nothing else
    this.holders = Array.from({ length: 8 }, () => account().address);
    this.vaultIo = new Interface(code.SlowFuse.abi);
  }

  /** Choose the moment: so long ago that drand's key for the end of the vote exists by now. */
  async begin() {
    const head = await rpc('eth_getBlockByNumber', ['latest', false], this.nodes);
    for (let back = 780; ; back += 120) {
      const base = await rpc('eth_getBlockByNumber', [toBeHex(Number(head.number) - back).replace(/^0x0+/, '0x'), false], this.nodes);
      if (Number(head.timestamp) - Number(base.timestamp) > 330) { this.base = { number: Number(base.number), time: Number(base.timestamp), hash: base.hash }; break; }
      if (back > 1900) throw new Error('The chain is too fast for this page today.');
    }
    const look = async (to, io, name, args = []) => io.decodeFunctionResult(name, await rpc('eth_call', [{ to, data: io.encodeFunctionData(name, args) }, this.at], this.nodes))[0];
    this.core = await look(REGISTRY, REG, 'openFourCore');
    const [open, signer, wbnb, kept] = await Promise.all([look(REGISTRY, REG, 'isPresetCreateEnabled', [ROYALTY]), look(this.core, CORE, 'signer'), look(this.core, CORE, 'wrappedNative'), rpc('eth_getStorageAt', [this.core, SIGNER_SLOT, this.at], this.nodes)]);
    if (!open || BigInt(kept) !== BigInt(signer)) throw new Error('OpenFour has changed since this page was made.');
    Object.assign(this, { wbnb, signer });
    return this;
  }
  get at() { return toBeHex(this.base.number).replace(/^0x0+/, '0x'); }

  /** Everything up to the start of the vote, as calls of one block. */
  opening(seats) {
    const me = this.maker.address, made = {}, calls = [];
    for (const [i, name] of ['Seal', 'SemaphoreVerifier', 'SlowFuse'].entries()) {
      let code = this.code[name].bytecode;
      for (const [lib, places] of Object.entries(this.code[name].links ?? {})) for (const start of places) code = code.slice(0, 2 + 2 * start) + made[lib].slice(2).toLowerCase() + code.slice(42 + 2 * start);
      if (name === 'SlowFuse') code += coder.encode(['address', 'address', 'uint256[4]'], [ROUTER, made.SemaphoreVerifier, EVMNET.key]).slice(2);
      made[name] = getCreateAddress({ from: me, nonce: i });
      calls.push({ step: 'deploy', from: me, data: code, gas: 9_000_000 });
    }
    this.template = made.SlowFuse;
    const init = coder.encode(['address', 'uint32', 'uint16', 'uint16', 'address', 'uint16'], [this.community, 180, SEATS, 2, this.creator, 2500]);
    const form = coder.encode(['tuple(address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,bytes32,bytes)'], [[me, 300, 300, 90, 10, 0, 0, ether(10000), keccak256(toUtf8Bytes('SafuSkill.ForwardVault.v1')), coder.encode(['tuple(address,bytes)'], [[this.template, init]])]]);
    const order = coder.encode(['tuple(uint256,uint256,uint256,uint256,uint256,bool,address,tuple(string,string,string,uint256,uint256,uint256,address,bytes32,bytes,bytes,bytes,bytes,bytes,bytes))'],
      [[1n, ROYALTY, this.base.time + 3600, 0n, 0n, false, ZeroAddress, [this.name, this.symbol, '', ether(1e9), ether(8e8), ether(18), this.wbnb, ZeroHash, form, '0x', '0x', '0x', '0x', '0x']]]);
    const signature = this.maker.key.sign(hashMessage(getBytes(keccak256(solidityPacked(['string', 'uint256', 'address', 'bytes32'], ['createOpenFourToken', 56, me, keccak256(order)]))))).serialized;
    calls.push(call(me, this.core, CORE, 'createToken', [order, signature], { step: 'create', gas: 12_000_000 }));
    if (!this.token) return calls;
    const { token, wbnb, core } = this;
    calls.push(call(me, token, TOKEN, 'founder', [], { step: 'founder' }), call(me, token, TOKEN, 'symbol', [], { step: 'symbol' }));
    calls.push(call(me, wbnb, WRAPPED, 'deposit', [], { value: ether(60) }), call(me, wbnb, WRAPPED, 'approve', [core, 2n ** 255n]));
    calls.push(call(me, core, CORE, 'buyByBudget', [token, ether(25), 0, 0, '0x'], { step: 'raise', gas: 12_000_000 }), call(me, token, TOKEN, 'tokenPhase', [], { step: 'phase' }));
    calls.push(call(me, token, TOKEN, 'approve', [ROUTER, 2n ** 255n]));
    for (let i = 0; i < 3; i++) {
      calls.push(call(me, ROUTER, SWAP, 'swapExactETHForTokensSupportingFeeOnTransferTokens', [0, [wbnb, token], me, 2n ** 40n], { step: 'trade', value: ether(6) }));
      calls.push(call(me, ROUTER, SWAP, 'swapExactTokensForETHSupportingFeeOnTransferTokens', [ether(3e7), 0, [token, wbnb], me, 2n ** 40n], { step: 'trade' }));
    }
    if (!this.forward) return calls;
    calls.push(call(me, this.forward, FORWARD, 'clonedVault', [], { step: 'vault' }));
    if (!this.vault) return calls;
    const v = (name, args = [], more) => call(me, this.vault, this.vaultIo, name, args, more);
    for (const [i, holder] of this.holders.entries()) { // two seats each, and the vault gives nobody a third
      const take = (fresh, more) => call(holder, this.vault, this.vaultIo, 'join', [fresh.map((s) => s.commitment)], more);
      calls.push(call(me, token, TOKEN, 'transfer', [holder, 3n * SEAT]), call(holder, token, TOKEN, 'approve', [this.vault, 2n ** 255n]), take(seats.slice(2 * i, 2 * i + 2), { step: 'join' }));
      if (i === 7) calls.push(take([seats[16]], { step: 'third', fails: true }));
    }
    calls.push(v('startRound', [], { step: 'start' }), v('pot', [], { step: 'pot' }), v('getRound', [1], { step: 'round' }), v('commitments', [], { step: 'seats' }), v('bond', [], { step: 'bond' }));
    return calls;
  }

  /** blocks = [{ time, calls }]. Returns the answers in the same shape. */
  async play(blocks) {
    const rich = Object.fromEntries([this.maker, this.liar, this.watcher].map((a) => [a.address, { balance: toBeHex(ether(1000)) }]));
    const stateOverrides = { ...rich, [this.core]: { stateDiff: { [SIGNER_SLOT]: zeroPadValue(this.maker.address, 32) } } };
    const params = this.params = [{ blockStateCalls: blocks.map(({ time, calls }, i) => ({ blockOverrides: { time: toBeHex(time) }, ...(!i && { stateOverrides }), calls: calls.map(wire) })), validation: false }, this.at];
    const answer = await rpc('eth_simulateV1', params, this.nodes);
    this.gas = answer.reduce((sum, b) => sum + b.calls.reduce((s, c) => s + Number(c.gasUsed), 0), 0);
    return answer.map((b, i) => b.calls.map((c, k) => {
      const asked = blocks[i].calls[k], ok = Number(c.status) === 1;
      if (ok && asked.fails) throw new Error(`${asked.step ?? asked.name} was not refused`);
      if (!ok && !asked.fails) throw new Error(`${asked.step ?? asked.name}: ${reason(c)}`);
      return { step: asked.step, gas: Number(c.gasUsed), logs: c.logs, why: ok ? null : reason(c), value: ok && asked.io && c.returnData !== '0x' ? asked.io.decodeFunctionResult(asked.name, c.returnData) : null };
    }));
  }

  /** From nothing to the payout. options = what each of the sealed ballots says; the first one is the visitor's. */
  async run(options, { files, tell = () => {} } = {}) {
    const seats = Array.from({ length: 17 }, () => seat());
    const all = (answers, step) => answers.flat().filter((a) => a.step === step), one = (answers, step) => all(answers, step)[0];
    await this.begin();
    tell('begin', this.base);
    const start = this.base.time + 1;
    let answers;
    // Each address is known only after the call that makes it. So the same calls are played again, each time a little further.
    for (const [step, place] of [['create', 'token'], ['founder', 'forward'], ['vault', 'vault'], ['round', 'round']]) {
      answers = await this.play([{ time: start, calls: this.opening(seats) }]);
      this[place] = one(answers, step).value[0];
    }
    if (one(answers, 'phase').value[0] !== 3n) throw new Error('The token did not reach PancakeSwap.');
    const pot = one(answers, 'pot').value[0], r = this.round, commitments = [...one(answers, 'seats').value[0]], drandRound = Number(r.drandRound);
    tell('opened', { token: this.token, forward: this.forward, vault: this.vault, symbol: one(answers, 'symbol').value[0], pot, trades: all(answers, 'trade').length });
    const ballots = [];
    for (const [i, option] of options.entries()) {
      ballots.push(await ballot({ mine: seats[i], option, commitments, drandRound, where: { chainId: 56, vault: this.vault, n: 1 }, files }));
      tell('sealed', { done: ballots.length, of: options.length, first: ballots[0] });
    }
    const [key, before] = await Promise.all([fetchSignature(drandRound), fetchSignature(drandRound - 1)]);
    const pack = (list) => [toBeHex(list.reduce((sum, o, i) => sum | BigInt(o) << BigInt(2 * i), 0n), 32)];
    const { maker, liar, watcher } = this, v = (from, name, args = [], more) => call(from.address, this.vault, this.vaultIo, name, args, more);
    const cast = (b, more) => v(watcher, 'vote', [1, b.u, b.c, b.nullifier, [b.proof.a, b.proof.b, b.proof.c]], more);
    const open = Number(r.openFrom), bond = one(answers, 'bond').value[0], b = ballots[0];
    const wrong = options.map((o, i) => (i ? o : (o + 1) % 4)); // the lie: the visitor's own ballot is counted for something else
    const look = (when) => [call(maker.address, MULTICALL, BALANCE, 'getEthBalance', [this.creator], { step: `creator ${when}` }), call(maker.address, MULTICALL, BALANCE, 'getEthBalance', [this.community], { step: `community ${when}` }), call(maker.address, this.token, TOKEN, 'balanceOf', [DEAD], { step: `dead ${when}` }),
      call(maker.address, this.token, TOKEN, 'totalManualRewards', [], { step: `holders ${when}` }), v(maker, 'pot', [], { step: `pot ${when}` })];
    const blocks = [{ time: start, calls: this.opening(seats) },
      { time: Number(r.freezeAt), calls: [...ballots.map((x) => cast(x, { step: 'ballot' })), cast(b, { step: 'twice', fails: true }), v(liar, 'lightAndClaim', [1, before, pack(options)], { step: 'early', fails: true, value: bond })] },
      { time: open, calls: [v(liar, 'lightAndClaim', [1, key, pack(wrong)], { step: 'lie', value: bond }), v(watcher, 'refute', [1, 0, b.u, b.c, b.nullifier, pack(wrong)], { step: 'caught', gas: 8_000_000 }), v(maker, 'claim', [1, pack(options)], { step: 'count', value: bond * 2n })] } /* more is taken too and comes back: half of the liar's deposit is in the pot now */,
      { time: open + 181, calls: [...look('before'), v(maker, 'settle', [], { step: 'settle' }), ...look('after')] }];
    answers = await this.play(blocks);
    const settled = one(answers, 'settle').logs.map((log) => { try { return this.vaultIo.parseLog(log); } catch { return null; } }).find((e) => e?.name === 'Settled').args;
    const option = Number(settled.option);
    if (option === 1) { // the vault buys in slices, and the first one may go half an hour later
      blocks.push({ time: open + 181 + 1802, calls: [v(maker, 'executeBurn', [], { gas: 5_000_000 }), ...look('burned')] });
      answers = await this.play(blocks);
    }
    const change = (what, from = 'before', to = 'after') => one(answers, `${what} ${to}`).value[0] - one(answers, `${what} ${from}`).value[0];
    return { option, amount: settled.amount, done: settled.done, counts: [0, 1, 2, 3].map((o) => options.filter((x) => x === o).length), drandRound, pot, bond, gas: this.gas, calls: answers.flat().length,
      ballots: all(answers, 'ballot').length, twice: one(answers, 'twice').why, early: one(answers, 'early').why, third: one(answers, 'third').why, creator: change('creator'), caught: one(answers, 'caught').gas,
      community: change('community'), holders: change('holders'), potLeft: one(answers, 'pot after').value[0], burned: option === 1 ? change('dead', 'after', 'burned') : 0n };
  }
}
const reason = (c) => { try { return coder.decode(['string'], `0x${(c.returnData && c.returnData !== '0x' ? c.returnData : c.error?.data).slice(10)}`)[0]; } catch { return c.error?.message ?? 'refused'; } };

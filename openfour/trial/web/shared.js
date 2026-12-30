// What the trial page, check.js and finish.js share: everything is read from the chain, starting from
// the hash of the one setup transaction.
import { AbiCoder, Contract, concat, parseEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { ENGINE_ABI } from '../../../engine/lib-js/abi.js';
import { decrypt32, verifyBeacon } from '../../../engine/lib-js/drand.js';
import { openEnvelope } from '../../../engine/lib-js/envelope.js';
import { sigmaFor } from '../../scripts/open.js';

export const CHAIN = 97;
export const ENGINE = '0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2';
export const ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
export const RPC = 'https://bsc-testnet-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const POT = parseEther('0.01');
export const OPTIONS = ['keep', 'buy and burn', 'holders', 'community'];
export const NOTE = 'Trial run of SealedRoyalty on BNB testnet. The token is a stand-in made for this trial; OpenFour is not part of this run.';

export const SETUP_ABI = ['event TrialCreated(address indexed founder, address template, address token, address vault, address community)'];
export const VAULT_ABI = [
  'function taxVaultToken() view returns (address)', 'function community() view returns (address)',
  'function votePeriod() view returns (uint32)', 'function openPeriod() view returns (uint32)',
  'function engine() view returns (address)', 'function router() view returns (address)',
  'function roundCount() view returns (uint256)', 'function pot() view returns (uint256)',
  'function getRound(uint256) view returns ((uint256 matchId, uint256 engineRound, uint64 drandRound, uint40 closeAt, uint40 openFrom, uint40 openUntil, bool settled, uint256 quorum, uint256[4] weight))',
  'function votes(uint256, address) view returns (bytes32 ciphertextHash, uint256 weight)',
  'function locked(address) view returns (uint256)', 'function lockedUntil(address) view returns (uint256)',
  'function startRound() payable returns (uint256)', 'function vote(bytes ciphertext, uint256 amount, bytes signature)',
  'function open(uint256 n, address voter, bytes ciphertext, bytes32 sigma)', 'function settle()', 'function unlock()',
  'event RoundStarted(uint256 indexed n, uint256 matchId, uint256 engineRound, uint64 drandRound, uint256 closeAt)',
  'event Voted(uint256 indexed n, address indexed voter, uint256 weight, bytes ciphertext)',
  'event Opened(uint256 indexed n, address indexed voter, uint8 option, uint256 weight)',
  'event Settled(uint256 indexed n, uint8 option, uint256 amount, bool done)',
];
export const TOKEN_ABI = [
  'function balanceOf(address) view returns (uint256)', 'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
];

/** Logs of one address over any range, in pieces a public node accepts. */
export async function logs(read, address, from, to) {
  const out = [];
  for (let a = from; a <= to; a += 5000) out.push(...await read.getLogs({ address, fromBlock: a, toBlock: Math.min(a + 4999, to) }));
  return out;
}

/** The setup transaction's contracts, or null while it has no receipt. */
export async function setupOf(read, setupTx) {
  const receipt = await read.getTransactionReceipt(setupTx);
  if (!receipt) return null;
  const iface = new Contract(ENGINE, SETUP_ABI).interface;
  const event = receipt.status === 1 && receipt.logs.filter(l => l.address === receipt.contractAddress).map(l => iface.parseLog(l)).find(Boolean);
  if (!event) throw new Error('This is not the setup transaction of a trial.');
  const { founder, template, token, vault, community } = event.args;
  // only the person who sent it: a link must not be able to name someone else as the voter
  if (founder !== receipt.from) throw new Error('This is not the setup transaction of a trial.');
  return { tx: setupTx, block: receipt.blockNumber, founder, template, token, vault, community };
}

/** Where round 1 stands, from contract state only. */
export async function stateOf(read, setup) {
  const vault = new Contract(setup.vault, VAULT_ABI, read);
  const token = new Contract(setup.token, TOKEN_ABI, read);
  const [count, balance, allowance, locked, lockedUntil] = await Promise.all([vault.roundCount(), token.balanceOf(setup.founder),
    token.allowance(setup.founder, setup.vault), vault.locked(setup.founder), vault.lockedUntil(setup.founder)]);
  const state = { started: count > 0n, voted: false, opened: false, settled: false, balance, allowance, locked, lockedUntil: Number(lockedUntil) };
  if (!state.started) return state;
  const [round, vote] = await Promise.all([vault.getRound(1), vault.votes(1, setup.founder)]);
  Object.assign(state, {
    matchId: Number(round.matchId), engineRound: Number(round.engineRound), drandRound: Number(round.drandRound),
    closeAt: Number(round.closeAt), openFrom: Number(round.openFrom), openUntil: Number(round.openUntil),
    settled: round.settled, voted: BigInt(vote.ciphertextHash) !== 0n,
  });
  state.opened = state.voted && vote.weight === 0n;
  return state;
}

/** Every event of the trial, by name, with the transaction that made it. */
export async function eventsOf(read, setup, to) {
  const found = {};
  const until = to ?? await read.getBlockNumber();
  for (const [address, abi] of [[setup.vault, VAULT_ABI], [setup.token, TOKEN_ABI]]) {
    const iface = new Contract(address, abi).interface;
    for (const log of await logs(read, address, setup.block, until)) {
      const event = iface.parseLog(log);
      if (!event) continue;
      (found[event.name] ??= []).push({ args: event.args, tx: log.transactionHash, block: log.blockNumber });
    }
  }
  return found;
}

/** The record of a trial, like testnet/match-1.json of the engine, built from chain data and drand. */
export async function recordOf(read, setupTx, beacon) {
  const setup = await setupOf(read, setupTx);
  if (!setup) throw new Error('The setup transaction is not on the chain.');
  const state = await stateOf(read, setup);
  const events = await eventsOf(read, setup);
  const tx = (name, pick = () => true) => events[name]?.find(e => pick(e.args))?.tx;
  const founder = a => a.n === 1n && a.voter === setup.founder;
  const transactions = {
    setup: setupTx,
    start: tx('RoundStarted', a => a.n === 1n),
    approve: tx('Approval', a => a.owner === setup.founder && a.spender === setup.vault && a.value > 0n),
    vote: tx('Voted', founder),
    open: tx('Opened', founder),
    settle: tx('Settled', a => a.n === 1n),
    unlock: tx('Transfer', a => a.from === setup.vault && a.to === setup.founder),
  };
  const record = {
    chain: CHAIN, note: NOTE, engine: ENGINE, router: ROUTER, template: setup.template, standInToken: setup.token,
    vault: setup.vault, community: setup.community, founder: setup.founder, transactions,
    links: Object.fromEntries(Object.entries(transactions).filter(([, h]) => h).map(([k, h]) => [k, `${EXPLORER}/tx/${h}`])),
  };
  if (!state.started) return record;
  const { matchId, engineRound, drandRound, closeAt, openFrom, openUntil } = state;
  record.round = { matchId, engineRound, drandRound, closeAt, openFrom, openUntil };
  const ciphertext = events.Voted?.find(e => founder(e.args))?.args.ciphertext;
  if (ciphertext) record.round.ciphertext = ciphertext;
  const opened = events.Opened?.find(e => founder(e.args));
  if (opened) {
    record.round.drandSignature = await beacon(drandRound);
    record.round.sigma = sigmaFor(record.round.drandSignature, ciphertext);
    record.round.openedOption = OPTIONS[Number(opened.args.option)];
  }
  const settled = events.Settled?.find(e => e.args.n === 1n);
  if (settled) {
    Object.assign(record.round, { result: OPTIONS[Number(settled.args.option)], paid: settled.args.amount.toString(), done: settled.args.done, settleBlock: settled.block });
  }
  return record;
}

/** The code of the deployed template with the constructor's immutable values blanked, as the compiler leaves it. */
export function blank(code, references) {
  const chars = code.slice(2).split('');
  for (const spots of Object.values(references)) for (const { start, length } of spots) chars.fill('0', 2 * start, 2 * (start + length));
  return chars.join('');
}

/** Are these really SealedRoyalty, set up as the trial says? `record` needs transactions.setup, template, vault, standInToken, community. */
export async function checkContracts(read, record, artifact) {
  const checks = [];
  const check = (name, ok) => checks.push({ name, ok: !!ok });
  const sent = await read.getTransaction(record.transactions.setup);
  const constructor = AbiCoder.defaultAbiCoder().encode(['address', 'address'], [ENGINE, ROUTER]);
  const expected = concat([artifact.setupBytecode, AbiCoder.defaultAbiCoder().encode(['bytes', 'address'], [concat([artifact.bytecode, constructor]), record.community])]);
  check('the setup transaction is this code (TrialSetup, stand-in token, template) with a 0.01 pot', sent.data === expected && sent.value === POT);
  const code = await read.getCode(record.template);
  check('the template is the code in src/', blank(code, artifact.immutableReferences) === blank(artifact.deployedBytecode, artifact.immutableReferences));
  const template = new Contract(record.template, VAULT_ABI, read);
  check('the template uses the live engine and router', await template.engine() === ENGINE && await template.router() === ROUTER);
  check('the vault is a clone of that template',
    await read.getCode(record.vault) === `0x363d3d373d3d3d363d73${record.template.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`);
  const vault = new Contract(record.vault, VAULT_ABI, read);
  check('the vault is set to the token, the community address, 10 minutes and 1 hour',
    await vault.taxVaultToken() === record.standInToken && await vault.community() === record.community
      && await vault.votePeriod() === 600n && await vault.openPeriod() === 3600n);
  return checks;
}

/**
 * Check a record against the chain and drand, not against itself. `artifact` is the compiler's output for
 * SealedRoyalty: { deployedBytecode, immutableReferences }. Returns { verdict, checks, record }.
 */
export async function checkTrial(read, setupTx, artifact, beacon) {
  const record = await recordOf(read, setupTx, beacon);
  const checks = await checkContracts(read, record, artifact);
  const check = (name, ok) => checks.push({ name, ok: !!ok });
  const round = record.round;
  if (round) {
    const match = await new Contract(ENGINE, ENGINE_ABI, read).getMatch(round.matchId);
    check('the engine match belongs to the vault', match.funder === record.vault && match.rules === record.vault && Number(match.firstRound) === round.engineRound);
  }
  if (round?.openedOption) {
    check("drand's signature for the round is genuine", verifyBeacon(round.drandRound, round.drandSignature));
    const context = { chainId: CHAIN, engine: ENGINE, matchId: round.matchId, roundId: round.engineRound, index: 1, drandRound: round.drandRound };
    // the whole of tlock here, V included, not only what the contract checks
    const own = await openEnvelope(context, 4, { voter: record.founder, side: 0, ciphertext: round.ciphertext }, round.drandSignature);
    check('tlock opens the envelope to the same option off chain', own.option !== undefined && OPTIONS[own.option] === round.openedOption);
  }
  if (round?.result) {
    check('the result is the opened vote, or keep if nothing was opened', round.result === (round.openedOption ?? 'keep'));
    if (round.result === 'community' && round.done) {
      const block = round.settleBlock;
      const balance = n => read.getBalance(record.community, n);
      const receipt = await read.getTransactionReceipt(record.transactions.settle);
      let gas = 0n;
      if (receipt.from === record.community) gas = receipt.gasUsed * receipt.gasPrice;
      try {
        const rise = await balance(block) - await balance(block - 1) + gas;
        // another transfer to or from the address in the same block would change this
        check('the community address received the payment', rise === BigInt(round.paid));
      } catch {
        // not checked is not the same as checked
        checks.push({ name: 'the community address received the payment (this node gave no old balance: try another)', ok: null });
      }
    }
  }
  const failed = checks.some(c => c.ok === false);
  const verdict = failed ? 'MISMATCH' : !round?.result || checks.some(c => c.ok === null) ? 'INCOMPLETE' : round.result === 'community' && round.done ? 'OK' : 'NOT PAID';
  return { verdict, checks, record };
}

// What the page, check.js and finish.js share. Everything is read from the chain, starting from the one setup transaction.
import { AbiCoder, Contract, Interface, concat, parseEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { ENGINE_ABI } from '../../../engine/lib-js/abi.js';
import { verifyBeacon } from '../../../engine/lib-js/drand.js';
import { openEnvelope } from '../../../engine/lib-js/envelope.js';
import { CHAIN, ENGINE, EXPLORER, OPTIONS, ROUTER, TOKEN_ABI, VAULT_ABI, blank, logs } from '../../trial/web/shared.js';

// The SealedRoyalty template that the first public trial put on the chain (28 Dec 2026).
export const TEMPLATE = '0x59B9324766fD059E769A12485A09508572b19ccf';
export const POT = parseEther('0.01');
export const GAS_EACH = parseEther('0.001');
export const OPENING = 3 * 3600;

/** The script of the round. All six wallets belong to the person who runs it. */
export const VOTERS = [
  { name: 'Voter 1', tokens: 180, option: 3 },
  { name: 'Voter 2', tokens: 210, option: 0 },
  { name: 'Voter 3', tokens: 160, option: 3 },
  { name: 'Voter 4', tokens: 120, option: 1 },
  { name: 'Spoiler', tokens: 30, option: 0, cheat: 'spoil', plan: 'damages its own envelope on purpose' },
  { name: 'Copycat', tokens: 20, option: 3, cheat: 'copy', plan: "sends a copy of voter 1's envelope as its own" },
];
export const AMOUNTS = VOTERS.map(v => parseEther(String(v.tokens)));
export const SETUP_ABI = [
  'constructor(address template, address community, address[] voters, uint256[] amounts, uint256 pot, uint256 gasEach) payable',
  'event CrowdCreated(address indexed founder, address template, address token, address vault, address community, address[] voters)',
];
const iface = new Interface(SETUP_ABI);

/** The contracts of a round, or null while its setup transaction has no receipt. */
export async function setupOf(read, tx) {
  const receipt = await read.getTransactionReceipt(tx);
  if (!receipt) return null;
  const event = receipt.status === 1 && receipt.logs.filter(l => l.address === receipt.contractAddress).map(l => iface.parseLog(l)).find(Boolean);
  if (!event) throw new Error('This is not the setup transaction of a round.');
  const { founder, template, token, vault, community, voters } = event.args;
  return { tx, block: receipt.blockNumber, founder, template, token, vault, community, voters: [...voters] };
}

/** Is this really SealedRoyalty, set up as the page says? */
export async function checkContracts(read, setup, artifact) {
  const checks = [];
  const check = (name, ok) => checks.push({ name, ok: !!ok });
  const sent = await read.getTransaction(setup.tx);
  const args = iface.encodeDeploy([TEMPLATE, setup.community, setup.voters, AMOUNTS, POT, GAS_EACH]);
  check('the setup transaction is this code, with these six voters and amounts', sent.data === concat([artifact.setupBytecode, args]));
  check('the template is the code in src/', setup.template === TEMPLATE
    && blank(await read.getCode(TEMPLATE), artifact.immutableReferences) === blank(artifact.deployedBytecode, artifact.immutableReferences));
  const template = new Contract(TEMPLATE, VAULT_ABI, read);
  check('the template uses the live engine and router', await template.engine() === ENGINE && await template.router() === ROUTER);
  check('the vault is a clone of that template', await read.getCode(setup.vault) === `0x363d3d373d3d3d363d73${TEMPLATE.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`);
  const vault = new Contract(setup.vault, VAULT_ABI, read);
  const [token, community, vote, open] = await Promise.all([vault.taxVaultToken(), vault.community(), vault.votePeriod(), vault.openPeriod()]);
  check('the vault is set to the token, the community address, 10 minutes and 3 hours',
    token === setup.token && community === setup.community && vote === 600n && open === BigInt(OPENING));
  return checks;
}

/** Where round 1 stands, from contract state only. */
export async function stateOf(read, setup) {
  const vault = new Contract(setup.vault, VAULT_ABI, read);
  const [round, pot, ...voters] = await Promise.all([vault.getRound(1), vault.pot(), ...setup.voters.map(async address => {
    const [vote, locked, lockedUntil] = await Promise.all([vault.votes(1, address), vault.locked(address), vault.lockedUntil(address)]);
    const voted = BigInt(vote.ciphertextHash) !== 0n;
    return { address, voted, opened: voted && vote.weight === 0n, locked, lockedUntil: Number(lockedUntil) };
  })]);
  return {
    matchId: Number(round.matchId), engineRound: Number(round.engineRound), drandRound: Number(round.drandRound), closeAt: Number(round.closeAt),
    openFrom: Number(round.openFrom), openUntil: Number(round.openUntil), settled: round.settled, quorum: round.quorum, weight: [...round.weight], pot, voters,
  };
}
export const contextOf = s => ({ chainId: CHAIN, engine: ENGINE, matchId: s.matchId, roundId: s.engineRound, index: 1, drandRound: s.drandRound });

/** The events of the vault and token, by name. Reading stops a little after the result, so an old round stays quick to check. */
export async function eventsOf(read, setup) {
  const found = {}, last = await read.getBlockNumber();
  const kinds = [[setup.vault, new Interface(VAULT_ABI)], [setup.token, new Interface(TOKEN_ABI)]];
  for (let from = setup.block, end = last; from <= end; from += 5000) {
    for (const [address, abi] of kinds) {
      for (const log of await logs(read, address, from, Math.min(from + 4999, last))) {
        const event = abi.parseLog(log);
        if (event) (found[event.name] ??= []).push({ args: event.args, tx: log.transactionHash, block: log.blockNumber });
      }
    }
    if (found.Settled && end === last) end = Math.min(last, from + 5000);
  }
  return found;
}

/** Recompute a round from chain data and drand. Returns { verdict, checks, record }. */
export async function checkRound(read, tx, artifact, beacon) {
  const setup = await setupOf(read, tx);
  if (!setup) throw new Error('The setup transaction is not on the chain.');
  const [state, events, checks] = await Promise.all([stateOf(read, setup), eventsOf(read, setup), checkContracts(read, setup, artifact)]);
  const check = (name, ok) => checks.push({ name, ok: !!ok });
  const match = await new Contract(ENGINE, ENGINE_ABI, read).getMatch(state.matchId);
  check('the engine match belongs to the vault', match.funder === setup.vault && match.rules === setup.vault && Number(match.firstRound) === state.engineRound);

  const voted = events.Voted ?? [], opened = events.Opened ?? [], settled = events.Settled?.find(e => e.args.n === 1n);
  const released = (await read.getBlock('latest')).timestamp >= state.openFrom + 3;
  const signature = released ? await beacon(state.drandRound) : null;
  if (signature) check("drand's signature for the round is genuine", verifyBeacon(state.drandRound, signature));
  const voters = [], tally = [0n, 0n, 0n, 0n];
  for (const [i, address] of setup.voters.entries()) {
    const vote = voted.find(e => e.args.voter === address), open = opened.find(e => e.args.voter === address);
    const row = { name: VOTERS[i].name, address, weight: String(vote?.args.weight ?? 0n), voteTx: vote?.tx, openTx: open?.tx };
    if (vote) row.ciphertext = vote.args.ciphertext;
    if (vote && signature) {
      const own = await openEnvelope(contextOf(state), 4, { voter: address, side: 0, ciphertext: vote.args.ciphertext }, signature);
      row.offChain = own.option === undefined ? own.spoiled : OPTIONS[own.option];
    }
    if (open) { row.onChain = OPTIONS[Number(open.args.option)]; tally[Number(open.args.option)] += open.args.weight; }
    voters.push(row);
  }
  const record = {
    chain: CHAIN, note: 'Six wallets of one person on BNB testnet, following a script. The token is a stand-in; OpenFour is not part of this run.',
    engine: ENGINE, setupTx: tx, founder: setup.founder, template: setup.template, standInToken: setup.token, vault: setup.vault, community: setup.community,
    round: { matchId: state.matchId, engineRound: state.engineRound, drandRound: state.drandRound, closeAt: state.closeAt, openFrom: state.openFrom, openUntil: state.openUntil, drandSignature: signature ?? undefined },
    voters, link: `${EXPLORER}/tx/${tx}`,
  };
  if (!settled) return { verdict: 'NOT FINISHED', checks, record };

  Object.assign(record, { settleTx: settled.tx, result: OPTIONS[Number(settled.args.option)], paid: settled.args.amount.toString() });
  check('all six votes were sealed before voting closed', voted.length === 6 && new Set(voted.map(e => e.args.voter)).size === 6);
  const honest = voters.filter((_, i) => !VOTERS[i].cheat), cheats = voters.filter((_, i) => VOTERS[i].cheat);
  check('the four honest votes opened on chain, and tlock opens them to the same choice', honest.every(v => v.onChain && v.onChain === v.offChain));
  check('the damaged envelope and the copied one do not open, on chain or off', cheats.every(v => !v.onChain && v.offChain && !OPTIONS.includes(v.offChain)));
  check("the copy really is voter 1's envelope", voters[5].ciphertext === voters[0].ciphertext);
  check("the vault's count is the sum of the opened votes", tally.every((w, i) => w === state.weight[i]));
  const best = tally.reduce((a, b) => (b > a ? b : a)), top = tally.flatMap((w, i) => (w === best ? [i] : []));
  const total = tally.reduce((a, b) => a + b);
  check('the result is the choice with the most tokens', total >= state.quorum && total > 0n && top.length === 1 && Number(settled.args.option) === top[0]);
  if (record.result === 'community') {
    try {
      const [after, before] = await Promise.all([read.getBalance(setup.community, settled.block), read.getBalance(setup.community, settled.block - 1)]);
      check('the community address received the pot', settled.args.done && after - before === settled.args.amount);
    } catch {
      checks.push({ name: 'the community address received the pot (this node gave no old balance: try another)', ok: null }); // not checked is not the same as checked
    }
  }
  const verdict = checks.some(c => c.ok === false) ? 'MISMATCH' : checks.some(c => c.ok === null) ? 'INCOMPLETE' : 'OK';
  return { verdict, checks, record };
}

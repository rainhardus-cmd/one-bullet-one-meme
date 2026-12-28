// Check a round from public data only: the chain and drand. Same code in Node and the browser.
import { AbiCoder, Contract, ZeroHash, encodeBytes32String, getAddress, keccak256, toUtf8Bytes } from 'ethers';
import { ENGINE_ABI, RULES_ABI, STATE } from './abi.js';
import { decrypt32, encrypt32, fetchBeacon, roundTime, verifyBeacon } from './drand.js';
import { openEnvelope } from './envelope.js';
import * as duel from './rules/duel.js';
import * as vote from './rules/vote.js';

// Chainlink's VRF v2.5 wrapper. On a public chain any other address could hand out chosen numbers.
export const KNOWN_WRAPPERS = { 97: '0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94' };
const LOCAL_CHAINS = [31337n];
const coder = AbiCoder.defaultAbiCoder();
const SEED_DOMAIN = keccak256(toUtf8Bytes('SealDrawEngine.seed.v1'));

class Mismatch extends Error {}
class NotReady extends Error {}
const need = (condition, what) => { if (!condition) throw new Mismatch(what); };

async function logs(contract, filter, from, to, step) {
  const out = [];
  for (let at = from; at <= to; at += step) out.push(...await contract.queryFilter(filter, at, Math.min(to, at + step - 1)));
  return out;
}

/** First difference between what somebody published and what the chain and drand give. */
function firstDifference(claim, truth, path) {
  if (claim === null || typeof claim !== 'object') {
    return String(claim) === String(truth) ? null : `${path}: claimed ${JSON.stringify(claim)}, found ${JSON.stringify(truth)}`;
  }
  if (truth === null || typeof truth !== 'object') return `${path}: claimed an object, found ${JSON.stringify(truth)}`;
  if (Array.isArray(claim) && claim.length !== truth.length) return `${path}: claimed ${claim.length} entries, found ${truth.length}`;
  for (const key of Object.keys(claim)) {
    const diff = firstDifference(claim[key], truth[key], `${path}.${key}`);
    if (diff) return diff;
  }
  return null;
}

async function checkRound({ engine, context, round, match, state, beacons, logStep, now }) {
  const { roundId, index } = context;
  const name = `round ${roundId}`;
  const status = STATE[Number(round.state)];
  const report = { roundId: Number(roundId), index, status, drandRound: Number(round.drandRound), envelopeHash: round.envelopeHash };
  if (status === 'Scheduled' || status === 'Requested') throw new NotReady(`${name} is not final (${status})`);

  const events = Number(round.firstBlock)
    ? await logs(engine, engine.filters.Sealed(roundId), Number(round.firstBlock), Number(round.lastBlock), logStep)
    : [];
  let running = ZeroHash;
  const counts = Array(Number(match.sides)).fill(0);
  const seen = new Set();
  for (const event of events) {
    const { voter, side, ciphertext } = event.args;
    need(Number(side) < counts.length, `${name}: envelope with side ${side}`);
    need(!seen.has(voter), `${name}: ${voter} sealed twice`);
    seen.add(voter);
    counts[Number(side)]++;
    running = keccak256(coder.encode(['bytes32', 'address', 'uint8', 'bytes32'], [running, voter, side, keccak256(ciphertext)]));
  }
  counts.forEach((count, side) => need(BigInt(count) === ((round.counts >> BigInt(32 * side)) & 0xffffffffn),
    `${name}: side ${side} has ${count} envelopes in the logs, the contract counted ${(round.counts >> BigInt(32 * side)) & 0xffffffffn}`));
  need(running === round.envelopeHash, `${name}: envelope logs do not give the running hash in the contract`);
  report.counts = counts;
  if (status === 'Void') return { report: { ...report, note: 'void: no result, state unchanged' }, state };

  need(round.requestedAt >= round.closeAt, `${name}: number requested before envelopes closed`);
  need(Number(round.requestedAt) < roundTime(round.drandRound), `${name}: number requested after the envelopes could be opened`);
  const seed = await engine.seed(roundId);
  need(seed === keccak256(coder.encode(['bytes32', 'uint256', 'address', 'uint256', 'uint256'],
    [SEED_DOMAIN, context.chainId, context.engine, roundId, round.word])), `${name}: seed does not come from the VRF word`);

  if (now < roundTime(round.drandRound)) throw new NotReady(`${name}: drand round ${round.drandRound} is not published yet`);
  const signature = await beacons(Number(round.drandRound));
  need(verifyBeacon(Number(round.drandRound), signature), `${name}: drand signature is not valid`);

  // Without this, a broken build would read every envelope as spoiled and still agree with itself.
  const probe = crypto.getRandomValues(new Uint8Array(32));
  const opened32 = await decrypt32(signature, await encrypt32(Number(round.drandRound), probe));
  if (!opened32 || !probe.every((byte, i) => opened32[i] === byte)) throw new Error('decryption does not work on this machine');

  const options = Number(match.options);
  const tally = Array(counts.length * options).fill(0);
  report.seed = seed;
  report.envelopes = [];
  for (const event of events) {
    const envelope = { voter: event.args.voter, side: Number(event.args.side), ciphertext: event.args.ciphertext };
    const opened = await openEnvelope(context, options, envelope, signature);
    if ('option' in opened) tally[envelope.side * options + opened.option]++;
    report.envelopes.push({ voter: envelope.voter, side: envelope.side, ...opened });
  }
  report.tally = tally;
  return { report, seed, tally, state };
}

/**
 * provider: ethers provider. engine: address. roundId: the round to check; earlier rounds of its match are
 * checked first, because they carry the state. claim: a report somebody published; every field it states is
 * compared (a field it leaves out is not checked).
 * Returns { verdict: 'OK' | 'MISMATCH' | 'NOT READY', reason, rounds, ... }.
 */
export async function verify({ provider, chainId, engine: address, roundId, claim, expectRules,
  beacons = fetchBeacon, logStep = 5000, now = Math.floor(Date.now() / 1000) }) {
  const out = { verdict: 'OK', reason: null, warnings: [], rounds: [] };
  try {
    const network = await provider.getNetwork();
    need(chainId === undefined || BigInt(chainId) === network.chainId, `RPC serves chain ${network.chainId}, not ${chainId}`);
    out.chainId = Number(network.chainId);
    out.engine = getAddress(address);
    need(await provider.getCode(address) !== '0x', 'no contract at this address');
    const engine = new Contract(address, ENGINE_ABI, provider);
    const wrapper = await engine.wrapper();
    out.wrapper = wrapper;
    const known = KNOWN_WRAPPERS[out.chainId];
    if (known) need(wrapper === known, `VRF wrapper is ${wrapper}, not Chainlink's ${known}`);
    else out.warnings.push(LOCAL_CHAINS.includes(network.chainId)
      ? 'local chain: the VRF is a mock and proves nothing about randomness'
      : `no known Chainlink wrapper for chain ${out.chainId}: check ${wrapper} yourself`);

    const asked = await engine.getRound(roundId);
    need(Number(asked.state) !== 0, `no round ${roundId}`);
    const match = await engine.getMatch(asked.matchId);
    out.matchId = Number(asked.matchId);
    out.rules = match.rules;
    out.voterRoot = match.voterRoot;
    if (match.voterRoot === ZeroHash) out.warnings.push('open match: anyone could seal, one person may hold many keys');
    need(!expectRules || getAddress(expectRules) === match.rules, `rules are ${match.rules}, expected ${expectRules}`);
    const rules = new Contract(match.rules, RULES_ABI, provider);
    const kind = await rules.kind();
    const local = [duel, vote].find(m => encodeBytes32String(m.kind) === kind) ?? null;
    if (!local) out.warnings.push('no local copy of these rules: the result comes from the rules contract alone');

    let state = '0x';
    for (let id = match.firstRound; id <= BigInt(roundId); id++) {
      const round = id === BigInt(roundId) ? asked : await engine.getRound(id);
      const context = { chainId: out.chainId, engine: out.engine, matchId: out.matchId, roundId: Number(id),
        index: Number(round.index), drandRound: Number(round.drandRound) };
      const checked = await checkRound({ engine, context, round, match, state, beacons, logStep, now });
      const report = checked.report;
      if (checked.seed) {
        const [newState, result] = await rules.resolve(checked.seed, round.index, checked.tally, state);
        if (local) {
          const mine = local.resolve(checked.seed, context.index, checked.tally, state);
          need(mine.state === newState && mine.result === result, `round ${id}: rules contract and local rules disagree`);
          report.detail = mine.detail;
        }
        state = newState;
        report.result = result;
      }
      report.stateAfter = state;
      out.rounds.push(report);
    }
    const done = Number(asked.index);
    out.match = local === duel ? duel.judge(state, done) : null;
    if (claim) {
      for (const claimed of claim.rounds ?? []) {
        const truth = out.rounds.find(r => r.roundId === Number(claimed.roundId));
        need(truth, `claim: round ${claimed.roundId} is not part of this check`);
        const diff = firstDifference(claimed, truth, `claim round ${claimed.roundId}`);
        need(!diff, diff);
      }
      if (claim.match) {
        const diff = firstDifference(claim.match, out.match, 'claim match');
        need(!diff, diff);
      }
      need(claim.match || claim.rounds?.length, 'claim is empty');
    }
  } catch (err) {
    if (err instanceof Mismatch) Object.assign(out, { verdict: 'MISMATCH', reason: err.message });
    else if (err instanceof NotReady) Object.assign(out, { verdict: 'NOT READY', reason: err.message });
    else throw err;
  }
  return out;
}

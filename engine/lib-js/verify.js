// Check a round from public data only: the chain and drand. Same code in Node and the browser.
import { AbiCoder, Contract, ZeroHash, encodeBytes32String, getAddress, keccak256 } from 'ethers';
import { ENGINE_ABI, RULES_ABI, STATE } from './abi.js';
import { decrypt32, encrypt32, fetchBeacon, roundTime, verifyBeacon } from './drand.js';
import { openEnvelope } from './envelope.js';
import { firstDifference, publishable } from './claim.js';
import { finalSeed, vrfSeed } from './seed.js';
import * as duel from './rules/duel.js';
import * as vote from './rules/vote.js';

// Chainlink's VRF v2.5 wrapper. On a public chain any other address could hand out chosen numbers.
export const KNOWN_WRAPPERS = { 97: '0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94' };
const LOCAL_CHAINS = [31337n];
const coder = AbiCoder.defaultAbiCoder();
// The engine's time limits before drand round R. The checker holds its own copy.
const R_BUFFER = 60;
const ANSWER_TIME = 60;

class Mismatch extends Error {}
class NotReady extends Error {}
const need = (condition, what) => { if (!condition) throw new Mismatch(what); };

async function logs(contract, filter, from, to, step) {
  const out = [];
  for (let at = from; at <= to; at += step) out.push(...await contract.queryFilter(filter, at, Math.min(to, at + step - 1)));
  return out;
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

  const opening = roundTime(round.drandRound);
  need(round.requestedAt >= round.closeAt, `${name}: number requested before envelopes closed`);
  need(Number(round.requestedAt) < opening - R_BUFFER - ANSWER_TIME, `${name}: number requested too close to drand round R`);
  need(round.answeredAt >= round.requestedAt && Number(round.answeredAt) < opening - R_BUFFER,
    `${name}: number arrived too close to drand round R`);
  need(await engine.vrfSeed(roundId) === vrfSeed(context, round.word, round.envelopeHash),
    `${name}: the contract's seed does not come from the VRF word and the envelope list`);

  if (now < opening) throw new NotReady(`${name}: drand round ${round.drandRound} is not published yet`);
  const signature = await beacons(Number(round.drandRound));
  need(verifyBeacon(Number(round.drandRound), signature), `${name}: drand signature is not valid`);
  const seed = finalSeed(context, round.word, round.envelopeHash, signature);

  // Without this, a broken build would read every envelope as spoiled and still agree with itself.
  const probe = crypto.getRandomValues(new Uint8Array(32));
  const opened32 = await decrypt32(signature, await encrypt32(Number(round.drandRound), probe));
  if (!opened32 || !probe.every((byte, i) => opened32[i] === byte)) throw new Error('decryption does not work on this machine');

  const options = Number(match.options);
  const tally = Array(counts.length * options).fill(0);
  report.seed = seed;
  report.signature = signature;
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
 * checked first, because they carry the state. matchId instead of roundId: the whole match, to its last
 * round. claim: a published result, publishable(report), which must be
 * equal in full. allowLocal: accept the mock VRF of a local demo chain (31337).
 * Returns { verdict: 'OK' | 'OK, BUT' | 'MISMATCH' | 'NOT READY', reason, rounds, ... }. 'OK, BUT' means
 * everything agrees but something a result depends on could not be checked: reason says what.
 */
export async function verify({ provider, chainId, engine: address, roundId, matchId, claim, expectRules, allowLocal = false,
  beacons = fetchBeacon, logStep = 5000, now = Math.floor(Date.now() / 1000) }) {
  const out = { verdict: 'OK', reason: null, warnings: [], rounds: [] };
  const unproven = [];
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
    else if (allowLocal && LOCAL_CHAINS.includes(network.chainId)) {
      out.warnings.push('local demo chain: the VRF is a mock and proves nothing about randomness');
    } else unproven.push(`the random number: ${wrapper} is not a known Chainlink wrapper on chain ${out.chainId}`);

    if (matchId !== undefined) {
      const whole = await engine.getMatch(matchId);
      need(Number(whole.rounds) !== 0, `no match ${matchId}`);
      roundId = whole.firstRound + whole.rounds - 1n;
    }
    const asked = await engine.getRound(roundId);
    need(Number(asked.state) !== 0, `no round ${roundId}`);
    const match = await engine.getMatch(asked.matchId);
    out.matchId = Number(asked.matchId);
    out.rules = match.rules;
    out.voterRoot = match.voterRoot;
    if (match.voterRoot === ZeroHash) out.warnings.push('open match: anyone could seal, one person may hold many keys');
    need(!expectRules || getAddress(expectRules) === match.rules, `rules are ${match.rules}, expected ${expectRules}`);
    const rules = new Contract(match.rules, RULES_ABI, provider);
    const kind = await rules.kind().catch(() => null);
    const local = [duel, vote].find(m => encodeBytes32String(m.kind) === kind) ?? null;
    const shape = { sides: Number(match.sides), options: Number(match.options), rounds: Number(match.rounds) };
    need(!local || local.fits(shape), `the rules call themselves ${local?.kind} but the match has another shape (${
      shape.sides} sides, ${shape.options} options, ${shape.rounds} rounds)`);
    if (!local && !expectRules) unproven.push(`the rules: ${match.rules} is unknown here and not pinned, and could change its answers`);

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
    out.match = local === duel ? duel.judge(state, done, shape.rounds) : null;
    if (claim !== undefined) {
      const diff = firstDifference(claim, publishable(out));
      need(!diff, diff);
    }
    if (unproven.length) Object.assign(out, { verdict: 'OK, BUT', reason: `not proven: ${unproven.join('; ')}` });
  } catch (err) {
    if (err instanceof Mismatch) Object.assign(out, { verdict: 'MISMATCH', reason: err.message });
    else if (err instanceof NotReady) Object.assign(out, { verdict: 'NOT READY', reason: err.message });
    else throw err;
  }
  return out;
}

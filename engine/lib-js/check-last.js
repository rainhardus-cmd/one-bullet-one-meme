// Every player is a checker: before a page seals a new choice, it verifies the last finished round itself.
import { Contract } from 'ethers';
import { ENGINE_ABI, STATE } from './abi.js';
import { roundTime } from './drand.js';
import { verify } from './verify.js';

export class CheckFailed extends Error {
  constructor(message, report) {
    super(message);
    this.name = 'CheckFailed';
    this.report = report;
  }
}

/**
 * Check the newest finished round before `roundId` in the same match (or `previousRoundId`, for example the
 * last round of the community's previous match).
 * published: async (roundId) => the result somebody published for it, or undefined if there is none.
 * Other options go to verify(). Returns { checked: roundId | null, line }.
 * Throws CheckFailed if anything disagrees or cannot be proven: do not seal then, show the message.
 */
export async function checkLastRound({ provider, engine, roundId, previousRoundId, published,
  now = Math.floor(Date.now() / 1000), ...options }) {
  const contract = new Contract(engine, ENGINE_ABI, provider);
  let first;
  let last;
  if (previousRoundId !== undefined) {
    first = last = BigInt(previousRoundId);
  } else {
    const round = await contract.getRound(roundId);
    if (Number(round.state) === 0) throw new CheckFailed(`There is no round ${roundId} on this contract.`);
    first = (await contract.getMatch(round.matchId)).firstRound;
    last = BigInt(roundId) - 1n;
  }
  for (let id = last; id >= first; id--) {
    const round = await contract.getRound(id);
    const state = STATE[Number(round.state)];
    if (state !== 'Void' && !(state === 'Drawn' && now >= roundTime(round.drandRound))) continue;
    const claim = published && await published(Number(id));
    const report = await verify({ ...options, provider, engine, roundId: id, claim, now });
    if (report.verdict === 'NOT READY') continue; // an earlier round of the match is still open
    if (report.verdict !== 'OK') {
      throw new CheckFailed(`Do not seal. The check of round ${id} failed: ${report.reason}`, report);
    }
    const what = state === 'Void' ? 'no result (void), ' : claim === undefined ? '' : 'published result matches, ';
    return { checked: Number(id), line: `Last round: ${what}checked by you` };
  }
  return { checked: null, line: 'No finished round to check yet' };
}

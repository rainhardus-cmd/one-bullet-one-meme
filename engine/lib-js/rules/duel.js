// "One Bullet. One Meme.": the duel rules, the same as src/rules/DuelRules.sol.
import { AbiCoder } from 'ethers';
import { pick } from '../uniform.js';

const coder = AbiCoder.defaultAbiCoder();
const SIDES = ['left', 'right'];
const TIERS = [
  { name: 'Pop', min: 20, max: 30, chance: 45, cap: 90 },
  { name: 'Bang', min: 31, max: 45, chance: 30, cap: 90 },
  { name: 'Boom', min: 46, max: 65, chance: 20, cap: 90 },
  { name: 'Big Boom', min: 66, max: 80, chance: 4, cap: 90 },
  { name: 'Legend', min: 90, max: 100, chance: 1, cap: 100 },
];
export const kind = 'one-bullet-one-meme.v1';
export const shape = { sides: 2, options: 6, maxRounds: 3 };
export const fits = m => m.sides === shape.sides && m.options === shape.options && m.rounds <= shape.maxRounds;

function bullet(seed, round, side, counts, start) {
  const players = counts.reduce((a, b) => a + b, 0);
  const callers = Math.max(...counts);
  const chamber = players ? counts.indexOf(callers) + 1 : 0; // a tie keeps the lower chamber
  const name = SIDES[side];
  const dodge = pick(seed, round, `${name}|act`, 3) === 2;
  let roll = pick(seed, round, `${name}|tier`, 100), tier = 0;
  while (roll >= TIERS[tier].chance) roll -= TIERS[tier++].chance;
  const { min, max } = TIERS[tier];
  const power = min + pick(seed, round, `${name}|power`, max - min + 1);
  return { chamber, pull: chamber ? (chamber - start + 6) % 6 + 1 : 0, callers, players, tier, power, dodge };
}

/** seed: 0x + 64 hex. tally: [left counts x6, right counts x6]. state: what the last round returned. */
export function resolve(seed, index, tally, state = '0x') {
  const hp = state === '0x' ? [100, 100] : coder.decode(['uint256', 'uint256'], state).map(Number);
  const pack = () => coder.encode(['uint256', 'uint256'], hp);
  if (!hp[0] || !hp[1]) return { state: pack(), result: '0x', detail: null };
  const hex = seed.slice(2).toLowerCase();
  const start = 1 + pick(hex, index, 'spin', 6);
  const b = [0, 1].map(side => bullet(hex, index, side, tally.slice(side * 6, side * 6 + 6), start));
  const steps = [];
  const last = Math.max(b[0].pull, b[1].pull);
  for (let pull = 1; pull <= last && hp[0] > 0 && hp[1] > 0; pull++) {
    const done = [0, 0];
    for (const side of [0, 1]) {
      const me = b[side], foe = b[1 - side];
      if (me.pull !== pull || me.dodge) continue;
      if (foe.pull === pull && foe.dodge) continue; // a dodge protects on its own pull only
      const quick = foe.pull === pull + 1 ? 2 : 1; // one chamber before theirs
      const size = Math.floor(me.power * (5000 * me.players + 10000 * me.callers) * quick / (10000 * me.players));
      done[side] = Math.min(TIERS[me.tier].cap, size, hp[1 - side]);
    }
    hp[1] -= done[0];
    hp[0] -= done[1];
    steps.push({ pull, chamber: (start - 1 + pull - 1) % 6 + 1, done: { left: done[0], right: done[1] }, hp: { left: hp[0], right: hp[1] } });
  }
  const both = key => [b[0][key], b[1][key]];
  const result = coder.encode(
    ['uint256', 'uint256[2]', 'bool[2]', 'uint256[2]', 'uint256[2]', 'uint256[2]'],
    [start, both('chamber'), both('dodge'), both('tier'), both('power'), hp],
  );
  const detail = {
    start,
    bullets: Object.fromEntries(SIDES.map((name, i) => [name, {
      chamber: b[i].chamber, act: b[i].dodge ? 'dodge' : 'fire', tier: TIERS[b[i].tier].name, power: b[i].power, callers: b[i].callers, players: b[i].players,
    }])),
    steps,
    hp: { left: hp[0], right: hp[1] },
  };
  return { state: pack(), result, detail };
}

/** After the last round, or at a knockout: who won. null while the match goes on. */
export function judge(state, roundsDone, rounds = shape.maxRounds) {
  const [left, right] = state === '0x' ? [100, 100] : coder.decode(['uint256', 'uint256'], state).map(Number);
  if (roundsDone < rounds && left && right) return null;
  return { winner: left === right ? 'draw' : left > right ? 'left' : 'right', hp: { left, right } };
}

// How much does a spy learn about one voter, when every ballot is public but no ballot has a name?
// The spy knows their own seats and ballots and takes those away. What is left is the same for all honest seats, so the chance
// that Ava's ballot says k is the share of the honest seats whose ballot says k. A seat that sent nothing counts as "did not vote".

/** counts: honest ballots for each option. others: honest seats, Ava's included. Returns the chances, "did not vote" last. */
export function knowledge(counts, others) {
  const cast = counts.reduce((a, b) => a + b, 0);
  if (others < 1 || cast > others) throw new Error('more ballots than seats');
  return [...counts, others - cast].map((x) => x / others);
}

/** Exact, over all possible results: how often the spy's best guess is right, and how often there is nothing left to guess. */
export function exposure(others, likes) {
  let guess = 0, certain = 0;
  const logs = likes.map(Math.log), facts = [0];
  for (let i = 1; i <= others; i++) facts.push(facts[i - 1] + Math.log(i));
  const visit = (left, k, counts, log) => {
    if (k === likes.length - 1) {
      const all = [...counts, left], chance = Math.exp(facts[others] + log - facts[left] + (left ? left * logs[k] : 0));
      const best = Math.max(...knowledge(all, others));
      guess += chance * best;
      if (best === 1) certain += chance;
      return;
    }
    for (let x = 0; x <= left; x++) visit(left - x, k + 1, [...counts, x], log - facts[x] + (x ? x * logs[k] : 0));
  };
  visit(others, 0, [], 0);
  return { guess, certain };
}

/** One honest vote, drawn from how much the options are liked. */
export function draw(likes, random = Math.random) {
  let x = random();
  for (const [k, like] of likes.entries()) if ((x -= like) < 0) return k;
  return likes.length - 1;
}

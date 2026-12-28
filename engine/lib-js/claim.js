// A published result must be the whole report, exactly: same keys, same types, same values.
const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

export function firstDifference(claim, truth, path = 'claim') {
  if (kind(claim) !== kind(truth)) return `${path}: claimed ${kind(claim)}, found ${kind(truth)}`;
  if (kind(truth) === 'array') {
    if (claim.length !== truth.length) return `${path}: claimed ${claim.length} entries, found ${truth.length}`;
  } else if (kind(truth) === 'object') {
    const extra = Object.keys(claim).find(key => !Object.hasOwn(truth, key));
    if (extra !== undefined) return `${path}.${extra}: claimed, but there is no such field`;
    const missing = Object.keys(truth).find(key => !Object.hasOwn(claim, key));
    if (missing !== undefined) return `${path}.${missing}: left out of the claim`;
  } else {
    return claim === truth ? null : `${path}: claimed ${JSON.stringify(claim)}, found ${JSON.stringify(truth)}`;
  }
  for (const key of Object.keys(truth)) {
    const diff = firstDifference(claim[key], truth[key], `${path}.${key}`);
    if (diff) return diff;
  }
  return null;
}

/** What an operator publishes, and what `claim` is compared with. */
export const publishable = report => JSON.parse(JSON.stringify({ rounds: report.rounds, match: report.match }));

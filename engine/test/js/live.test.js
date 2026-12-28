// Against the public drand network: seal to a round that does not exist yet, fail to open, wait, open.
// Runs only with LIVE=1 (npm run test:live). Takes about half a minute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decrypt32, encrypt32, fetchBeacon, roundAtOrAfter, roundTime } from '../../lib-js/index.js';

test('a choice stays closed until its round is published', { skip: !process.env.LIVE, timeout: 60_000 }, async () => {
  const round = roundAtOrAfter(Date.now() / 1000 + 20);
  const message = crypto.getRandomValues(new Uint8Array(32));
  const sealed = await encrypt32(round, message);
  await assert.rejects(fetchBeacon(round), /no drand beacon/);
  // the previous published signature does not open it
  assert.equal(await decrypt32(await fetchBeacon(round - 20), sealed), null);
  await new Promise(r => setTimeout(r, (roundTime(round) + 2) * 1000 - Date.now()));
  assert.deepEqual(await decrypt32(await fetchBeacon(round), sealed), message);
});

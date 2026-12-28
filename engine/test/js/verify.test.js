// The checker against a local chain, offline: the chain clock is set just before the recorded drand
// round, so the recorded signature opens the envelopes. Needs `forge build` and anvil.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Contract, Wallet, ZeroHash, keccak256, parseEther, toUtf8Bytes } from 'ethers';
import { CheckFailed, ENGINE_ABI, checkLastRound, drawRound, finalSeed, publishable, roundTime, sealEnvelope, submitBatches, verify } from '../../lib-js/index.js';
import { startChain, deploy } from '../../scripts/local.js';

const recorded = JSON.parse(readFileSync(new URL('../vectors/drand.json', import.meta.url), 'utf8'));
const R = recorded.context.drandRound;
const beacons = async round => {
  assert.equal(round, R);
  return recorded.signature;
};
const GWEI = 1_000_000_000n;

test('the checker', async t => {
  const chain = await startChain(roundTime(R) - 50_000);
  t.after(() => chain.stop());
  const operator = await chain.signer(0);
  const wrapper = await deploy(operator, 'MockVRFWrapper');
  const engine = await deploy(operator, 'SealDrawEngine', [await wrapper.getAddress()]);
  const address = await engine.getAddress();
  const c = new Contract(address, ENGINE_ABI, operator);
  const [duel, vote, wrong, unknown] = [
    await deploy(operator, 'DuelRules'), await deploy(operator, 'VoteRules', [4]),
    await deploy(operator, 'FakeRules', [], 'WrongShapeRules'), await deploy(operator, 'FakeRules', [], 'UnknownRules'),
  ];

  // one match of one round per rules contract, all sealed to the recorded drand round
  const closeAt = roundTime(R) - 600;
  const matches = [];
  for (const rules of [duel, vote, wrong, unknown]) {
    const schedule = [{ openAt: await chain.now(), closeAt, drandRound: R }];
    await (await c.openMatch(await rules.getAddress(), ZeroHash, 3n * GWEI, schedule, { value: parseEther('0.01') })).wait();
    const roundId = matches.length + 1;
    const context = { chainId: 31337, engine: address, matchId: roundId, roundId, index: 1, drandRound: R };
    const sides = rules === vote || rules === unknown ? 1 : 2;
    const envelopes = [];
    for (let i = 0; i < 4; i++) {
      const signer = new Wallet(keccak256(toUtf8Bytes(`verify-${i}`)));
      envelopes.push(await sealEnvelope({ context, signer, side: i % sides, option: i % 3 }));
    }
    await submitBatches({ signer: operator, engine: address, roundId, envelopes });
    matches.push(roundId);
  }
  await chain.warpTo(closeAt);
  for (const roundId of matches) {
    const requestId = await wrapper.nextId();
    await drawRound({ signer: operator, engine: address, roundId, gasPrice: GWEI });
    await (await wrapper.fulfill(requestId, 5n + BigInt(roundId), { gasLimit: 300_000 })).wait();
  }
  const check = (roundId, extra = {}) => verify({ provider: chain.provider, engine: address, roundId, beacons, allowLocal: true, ...extra });

  await t.test('honest rounds are OK', async () => {
    for (const id of [1, 2]) {
      const report = await check(id);
      assert.equal(report.verdict, 'OK', report.reason);
    }
  });

  await t.test('a claim must be the whole report, exactly', async () => {
    const honest = publishable(await check(1));
    assert.equal((await check(1, { claim: honest })).verdict, 'OK');
    const bad = {
      'empty object': {},
      'no rounds': { rounds: [], match: honest.match },
      'only a round id': { rounds: [{ roundId: 1 }] },
      'an invented key beside real ones': { winner: 'left', rounds: [{ roundId: 1, tally: {} }] },
      'an extra top-level key': { ...honest, winner: 'left' },
      'no match': { rounds: honest.rounds },
    };
    const change = edit => { const copy = structuredClone(honest); edit(copy.rounds[0]); return copy; };
    bad['object for an array'] = change(r => { r.tally = { ...r.tally }; });
    bad['text for a number'] = change(r => { r.tally = r.tally.map(String); });
    bad['one key missing'] = change(r => { delete r.result; });
    bad['one key extra'] = change(r => { r.note = 'x'; });
    bad['the text undefined'] = change(r => { r.extra = 'undefined'; });
    bad['shortened list'] = change(r => { r.envelopes.pop(); });
    for (const [name, claim] of Object.entries(bad)) assert.equal((await check(1, { claim })).verdict, 'MISMATCH', name);
  });

  await t.test('rules with a borrowed name and another shape are caught', async () => {
    const report = await check(3);
    assert.equal(report.verdict, 'MISMATCH', report.verdict);
    assert.match(report.reason, /shape/);
  });

  await t.test('unknown rules are not a plain OK unless pinned', async () => {
    const loose = await check(4);
    assert.equal(loose.verdict, 'OK, BUT');
    assert.match(loose.reason, /rules/);
    assert.equal((await check(4, { expectRules: await unknown.getAddress() })).verdict, 'OK');
  });

  await t.test('an unknown VRF wrapper is not a plain OK', async () => {
    const report = await check(1, { allowLocal: false });
    assert.equal(report.verdict, 'OK, BUT');
    assert.match(report.reason, /random number/);
  });

  // an RPC that reports the given fields of a round differently
  const lyingAbout = change => new Proxy(chain.provider, {
    get(target, key, proxy) {
      if (key === 'provider') return proxy;
      if (key === 'call') return async tx => {
        const out = await target.call(tx);
        const abi = new Contract(address, ENGINE_ABI).interface;
        if (tx.data.slice(0, 10) !== abi.getFunction('getRound').selector) return out;
        const round = abi.decodeFunctionResult('getRound', out)[0].toObject();
        return abi.encodeFunctionResult('getRound', [Object.assign(round, change)]);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  await t.test('a number requested or delivered too close to round R is refused', async () => {
    for (const [change, what] of [[{ requestedAt: BigInt(roundTime(R) - 30) }, /requested/], [{ answeredAt: BigInt(roundTime(R) - 30) }, /arrived/]]) {
      const report = await verify({ provider: lyingAbout(change), engine: address, roundId: 1, beacons, allowLocal: true });
      assert.equal(report.verdict, 'MISMATCH');
      assert.match(report.reason, what);
    }
  });

  await t.test('the seed is the same in the contract and the library', async () => {
    const report = await check(1);
    const round = await c.getRound(1);
    const context = { chainId: 31337, engine: address, roundId: 1 };
    assert.equal(report.rounds[0].seed, finalSeed(context, round.word, round.envelopeHash, recorded.signature));
    assert.equal(report.rounds[0].seed, await c.finalSeed(1, `0x${recorded.signature}`));
  });

  await t.test('a page checks the last round before it seals', async () => {
    const options = { provider: chain.provider, engine: address, previousRoundId: 1, beacons, allowLocal: true };
    const honest = publishable(await check(1));
    assert.deepEqual(await checkLastRound({ ...options, published: async () => honest }),
      { checked: 1, line: 'Last round: published result matches, checked by you' });
    assert.equal((await checkLastRound(options)).line, 'Last round: checked by you');
    const forged = structuredClone(honest);
    forged.rounds[0].detail.hp.left += 1;
    await assert.rejects(checkLastRound({ ...options, published: async () => forged }),
      err => err instanceof CheckFailed && /Do not seal/.test(err.message) && /hp/.test(err.message));
    // a mock random number is not accepted silently either
    await assert.rejects(checkLastRound({ ...options, allowLocal: false }), CheckFailed);
    // the first round of a match has nothing before it
    assert.deepEqual(await checkLastRound({ ...options, previousRoundId: undefined, roundId: 1 }),
      { checked: null, line: 'No finished round to check yet' });
  });
});

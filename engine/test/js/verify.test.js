// The checker against a local chain, offline: the chain clock is set just before the recorded drand
// round, so the recorded signature opens the envelopes. Needs `forge build` and anvil.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Contract, Wallet, ZeroHash, hexlify, keccak256, parseEther, toUtf8Bytes } from 'ethers';
import { CheckFailed, ENGINE_ABI, ENVELOPE_TYPES, checkLastRound, domain, drawRound, finalSeed, matchContexts, publishable, roundTime, sealEnvelope,
  sealMatch, submitBatches, submitMatch, verify } from '../../lib-js/index.js';
import * as duelRules from '../../lib-js/rules/duel.js';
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

  await t.test('three rounds sealed at once: one action, one batch, one number', async () => {
    const closeAt = await chain.now() + 120;
    const window = { openAt: await chain.now(), closeAt, drandRound: R };
    await (await c.openMatch(await duel.getAddress(), ZeroHash, 3n * GWEI, [window, window, window], { value: parseEther('0.01') })).wait();
    const matchId = Number(await c.matchCount());
    const contexts = await matchContexts({ provider: chain.provider, engine: address, matchId });
    assert.deepEqual(contexts.map(x => x.index), [1, 2, 3]);

    const keys = [0, 1, 2, 3, 4].map(i => new Wallet(keccak256(toUtf8Bytes(`shared-${i}`))));
    // players 0 to 3 load chamber 1 or 2; player 1 skips the second round
    const picks = [[0, 0, 0], [0, null, 0], [1, 1, 1], [1, 1, 1]];
    const sealed = [];
    for (const [i, options] of picks.entries()) {
      sealed.push(...await sealMatch({ contexts, signer: keys[i], side: i < 2 ? 0 : 1, options }));
    }
    assert.equal(sealed.length, 11);
    const own = sealed.filter(s => s.envelope.voter === keys[0].address).map(s => hexlify(s.envelope.ciphertext));
    assert.equal(new Set(own).size, 3, 'the same pick looks different in every round');
    // player 4 copies player 0's first envelope into the second round and signs it as their own
    const ciphertext = sealed[0].envelope.ciphertext;
    const signature = await keys[4].signTypedData(domain(31337, address), ENVELOPE_TYPES,
      { roundId: contexts[1].roundId, side: 0, ciphertextHash: keccak256(ciphertext) });
    sealed.push({ roundId: contexts[1].roundId, envelope: { voter: keys[4].address, side: 0, ciphertext, signature, proof: [] } });
    const receipts = await submitMatch({ signer: operator, engine: address, sealed });
    assert.equal(receipts.length, 1);

    await chain.warpTo(closeAt);
    const requestId = await wrapper.nextId();
    const first = contexts[0].roundId;
    await drawRound({ signer: operator, engine: address, roundId: first, gasPrice: GWEI });
    assert.equal(await wrapper.nextId(), requestId + 1n);

    // choose a mock number that ends the fight before the third round, so its picks stay unused
    const tallies = [0, 1, 2].map(r => {
      const tally = Array(12).fill(0);
      picks.forEach((options, i) => { if (options[r] !== null) tally[(i < 2 ? 0 : 6) + options[r]]++; });
      return tally;
    });
    const hashes = await Promise.all(contexts.map(async x => (await c.getRound(x.roundId)).envelopeHash));
    const koBeforeLast = word => {
      let state = '0x';
      for (let r = 0; r < 2; r++) {
        const context = { chainId: 31337, engine: address, roundId: contexts[r].roundId };
        state = duelRules.resolve(finalSeed(context, word, hashes[r], recorded.signature), r + 1, tallies[r], state).state;
      }
      return duelRules.judge(state, 2) !== null;
    };
    let word = 1n;
    while (!koBeforeLast(word)) word++;
    await (await wrapper.fulfill(requestId, word, { gasLimit: 300_000 })).wait();

    const report = await verify({ provider: chain.provider, engine: address, matchId, beacons, allowLocal: true });
    assert.equal(report.verdict, 'OK', report.reason);
    assert.equal(report.rounds.length, 3);
    assert.deepEqual(report.rounds.map(r => r.tally), tallies);
    assert.equal(report.rounds[1].envelopes.at(-1).spoiled, 'sealed for another voter or round');
    assert.equal(new Set(report.rounds.map(r => r.seed)).size, 3);
    assert.equal(report.rounds[2].result, '0x', 'knocked out before the last round');
    assert.equal(report.rounds[2].detail, null);
    assert.equal(report.rounds[2].stateAfter, report.rounds[1].stateAfter);
    assert.ok(report.match.winner);

    const options = { provider: chain.provider, engine: address, previousMatchId: matchId, beacons, allowLocal: true };
    const honest = publishable(report);
    assert.equal((await checkLastRound({ ...options, published: async () => honest })).line,
      'Last round: published result matches, checked by you');
    const forged = structuredClone(honest);
    forged.match.winner = forged.match.winner === 'left' ? 'right' : 'left';
    await assert.rejects(checkLastRound({ ...options, published: async () => forged }), CheckFailed);
  });
});

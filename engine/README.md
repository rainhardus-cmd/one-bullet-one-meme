# Seal Draw Engine

**A crowd seals choices in secret, then gets a draw that anyone can check.** For BNB Chain meme communities and small games. Built by DUDEBOMB for the BNB Privacy Hackathon, Four.meme track "Private Moves, Public Memes".

Meme communities plan and vote in the open, so a rival can read the plan and act first. Four steps fix that:

1. **Seal.** The browser encrypts each choice to a future [drand](https://drand.love) round with time-lock encryption. Nobody can read it before that time. After it, anybody can open every envelope. Each valid choice is then public, next to the key that sealed it, and counts. A malformed or copied envelope opens as *spoiled* and counts for nothing. There is no reveal step, so nobody can back out of a losing choice. Which side you joined and how many joined are visible at once.
2. **Draw.** After envelopes close, the contract asks Chainlink VRF for one number. Once per round. The answer must arrive before round R is published. The **seed** the rules use mixes three things: that number, the envelope list, and drand's signature for round R. So when Chainlink answers, neither it nor anybody else knows the outcome.
3. **Decide.** After round R anyone opens the envelopes off chain, counts them and gives the counts and the number to a small rules module (a view function on chain, with the same code in JavaScript). The result is not stored on chain.
4. **Check.** Anyone reruns everything from the chain and drand.

Players need no wallet and no BNB: the browser makes a throwaway key that signs each choice, and whoever runs the relayer pays the gas to send the envelopes in batches. Any other account can send a signed envelope too. There are no stakes, prizes, entry fees or tokens in the contracts.

## A whole match in one go

Rounds that follow each other with the very same `openAt`, `closeAt` and drand round R share a window. Players choose for every round at once, wait once, and then all rounds play straight after each other.

```js
const contexts = await matchContexts({ provider, engine, matchId });
const sealed = await sealMatch({ contexts, signer: freshKey, side, options: [2, null, 5] }); // null: sit that round out
await submitMatch({ signer: relayer, engine, sealed }); // any number of players, one transaction per 100 envelopes
```

- **One VRF number and one `draw` for the window.** Each round still gets its own seed, from its round id and its own envelope list. The window is drawn as a whole or void as a whole: no hole in the middle of a match.
- Picks for rounds after a knockout are opened like the others and have no effect.
- A key held by the page signs all envelopes in one click. A wallet would ask once per envelope.
- Rounds with later windows still work, each with its own number. Other overlaps are refused.
- `verify({ ..., matchId })`, `bin/verify.js <chainId> <engine> <matchId> --match` and `checkLastRound({ ..., previousMatchId })` check the whole match at once.

## Who sends `draw`, and what if nobody does

**Anyone may, once, from `closeAt` until `drawDeadline` (120 s before round R). In practice the operator runs a keeper that sends it right after `closeAt`; any player or rival can send it too.** The fee comes from the match's budget, so the sender pays only gas.

| What happens | Result |
| --- | --- |
| `draw` sent in time, answer arrives before `answerDeadline` (60 s before R) | Round is drawn |
| Nobody sends `draw` by `drawDeadline` | No result, ever |
| The answer is late | It is ignored. No result, ever |

A dead round stays `Scheduled` or `Requested` until somebody sends `voidRound(roundId)`. That is a transaction too, and anyone may send it. The match's unused budget can be refunded only after every round is drawn or voided.

R must be at least 240 s after `closeAt`, so there are at least 120 s to send `draw`. Results appear when R is published, a few minutes after close. Chainlink's answers seen on 2026-12-28 took about 7 s on BNB testnet (33 requests, longest 9 s) and 6 s on mainnet (6 requests), well inside the 60 s that is always left for them.

## Quick start

Needs Node 20.19+ and Foundry. The end-to-end run and the live test also need the public drand API.

```sh
npm ci
npm test            # Solidity tests, browser build, JavaScript tests (offline, recorded drand data)
npm run test:live   # seals to a future round on the public drand network, waits, opens
npm run e2e         # local chain: two teams, three rounds; a copied envelope, a forged report and a
                    # hidden envelope are all caught
npm run gas         # gas and cost table
npm run test:fork   # read-only: the real Chainlink wrapper on a local fork of BNB testnet
```

Check any round:

```sh
node bin/verify.js <chainId> <engine> <roundId> --rpc <url> [--claim report.json] [--rules 0x...]
```

It prints `OK`, `OK, BUT` (everything agrees, but the rules or the random source could not be checked, and it says which), `MISMATCH` with the first difference, or `NOT READY`. `--save` writes the result; `--claim` compares such a published file, which must be complete and exact. For the local demo chain add `--local-mock`. `--rules` fails unless the match uses the rules contract you expect. In a browser: `npm run build`, serve this folder over HTTP and open `web/verify.html` (same code).

## Every player is a checker

Before a page seals a new choice, let it check the last finished round itself:

```js
import { checkLastRound, sealEnvelope } from './lib-js/index.js';

const { line } = await checkLastRound({ provider, engine, roundId, published, expectRules });
// show `line`: "Last round: published result matches, checked by you"
// it throws CheckFailed ("Do not seal ...") if anything disagrees; then do not call sealEnvelope
```

`published(roundId)` returns the result your community posted for that round. For the first round of a new match pass `previousRoundId` from the match before. A check costs one drand fetch and about 20 ms per envelope.

## Use it in your meme community or game

On the page that takes the choice:

```js
import { sealEnvelope } from './lib-js/index.js'; // bundle it, with ethers, into your page
import { Wallet } from 'ethers';

// read from the contract; index is the round number inside the match
const context = { chainId: 97, engine, matchId, roundId, index, drandRound };
// side: the team, public. option: the choice, sealed.
const envelope = await sealEnvelope({ context, signer: Wallet.createRandom(), side: 0, option: 3 });
// send `envelope` to your relayer; it calls submitBatches({ signer, engine, roundId, envelopes })
```

To open a match, call `openMatch(rules, voterRoot, maxGasPrice, [(openAt, closeAt, drandRound)])` with BNB for the VRF fees. `maxGasPrice` (1 to 50 gwei; 3 gwei is plenty on BNB today) is the highest price `draw` may use in this match: a higher cap survives busy blocks, needs more money up front and lets the sender of `draw` spend more of it. `voterRoot` is 0 for anyone, or `voterTree([[keyAddress, side], ...]).root` for a fixed list, such as fresh keys registered by holders (not their wallet addresses, which would link choices to wallets).

To write your own game, implement `IRules` (`kind`, `shape` and `resolve`). Keep it free of changeable state. The checker then uses your contract; add a JavaScript copy to `verify.js` if you want a second opinion. Two are included:

| Module | What it does |
| --- | --- |
| `DuelRules` | "One Bullet. One Meme.", a two-team western duel (the separate demo web game of this entry): six chambers, three rounds, same numbers |
| `VoteRules` | Sealed fan vote; a tie is drawn among the tied options |

The same pattern fits a drop-rate draw in a gacha or enhancement game: players seal what they try, the number decides, anyone checks the rates.

## Parts

| Path | What |
| --- | --- |
| `src/SealDrawEngine.sol` | Envelopes, one VRF number per round, void rules. No owner |
| `src/rules/` | Rules modules |
| `lib-js/` | Seal, relay, verify. Runs in Node and the browser |
| `bin/verify.js`, `web/verify.html` | The checker |
| `scripts/` | Local demo, gas table, build, testnet helper |
| `test/` | Foundry and Node tests, recorded vectors |

An envelope on chain is 160 bytes: 32 bytes of content (version, side, choice, salt, and a tag that ties it to voter, round, match, contract and chain) plus what time-lock encryption adds. Details and limits: [THREAT-MODEL.md](THREAT-MODEL.md).

## Cost

Measured on a local chain, one duel round, voter list off, relayer pays. VRF fee from Chainlink's BNB testnet wrapper on 2026-12-28.

| Envelopes | Transactions | Total gas | BNB at 0.05 gwei | BNB at 1 gwei |
| --- | --- | --- | --- | --- |
| 10 | open, 1 batch, draw | 0.80M | 0.000057 | 0.0011 |
| 100 | open, 1 batch, draw | 4.18M | 0.000226 | 0.0045 |
| 500 | open, 5 batches, draw | 19.6M | 0.00099 | 0.020 |

About 38,000 gas per envelope in full batches, about 46,000 to 50,000 in small batches or with a voter list. VRF fee per draw: 0.0000167 BNB at 0.05 gwei, 0.00033 BNB at 1 gwei. The table is for one round. Runtime size: engine 9,612 bytes, `DuelRules` 4,686, `VoteRules` 2,045.

A three-round match, without the envelopes:

| Windows | Open | Draws | Draw gas | BNB at 0.05 gwei | BNB at 1 gwei |
| --- | --- | --- | --- | --- | --- |
| one per round | 286k | 3 | 366k | 0.000083 | 0.0017 |
| one shared | 286k | 1 | 122k | 0.000037 | 0.0007 |

## Four.meme and OpenFour

The engine is **not** an OpenFour module today. What OpenFour's public documentation supports:

- A preset is a set of modules (token, vault, curve, trade, migrate, optional custom data). A custom data module can store per-token state and receives Core's `afterHook` and `onMigrate` calls.
- Modules and presets are registered by OpenFour officials or governance after a submission and review. Developers cannot register them alone.

So the path is:

1. **Now, no registration.** A token launched on Four.meme is an ordinary token to this engine. Its team collects envelope keys from holders, fixes them as the match's voter list, and runs fan votes or games next to the token. Nothing touches trading.
2. **Later, with review.** A small custom data module could record which matches belong to a token, so pages can find them on chain. It is not written.

## Status and limits

- Works on a local chain with a **mock** VRF and real drand data. The end-to-end run sets the chain clock two hours back so the drand rounds are already out; the live test covers real waiting.
- One match has run on BNB testnet with the real Chainlink VRF: see [`testnet/`](testnet/README.md). Not on any mainnet. Not audited.
- The demo game still simulates its draw in the browser; it is not yet connected to this engine.
- There is no hosted relayer: `submitBatches` is the whole job, and you run it.
- A voter list limits keys, not people. The operator can delay or drop envelopes. See the threat model.

## Reviewed and fixed

An automated review of an earlier version found these problems. All are fixed and covered by tests. No person has audited the code.

- `draw` was accepted up to the second R is published, so a block clock running slightly behind let someone read every choice and then decide whether to draw.
- The checker accepted a rules contract that used a known name with a different shape.
- The checker accepted partial or wrongly typed published results, and printed a plain `OK` for unknown rules or random sources.
- The gas price cap was fixed at 3 gwei for everybody.
- A funder contract that cannot receive BNB could not get its budget back.

## Prior work

The DUDEBOMB character and a DUDEBOMB vault with daily random draws exist separately. The vault's code is **not** included here. New in this entry: time-locked sealed choices, the engine, the rules modules, the verifier and the duel.

## License

MIT, see [LICENSE](LICENSE). Dependencies: [DEPENDENCIES.md](DEPENDENCIES.md).

# Slow Fuse: how it works

A tax vault template for OpenFour. Holders of a meme token decide by sealed vote what happens to its royalty. [Try the idea in a minute](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/), without a wallet.

Not audited, not on mainnet. Tested with OpenFour's own kit on a local copy of BNB testnet.

## Where it attaches to OpenFour

OpenFour's "Unverified Royalty" lets a tax token name its own tax vault template. `ForwardVault` clones the template and passes it the founder share of the tax, keeping about 6% for the template author. Slow Fuse names no author, so it receives everything.

It works for a TaxToken with a founder share and WBNB as the quote. OpenFour labels this path unaudited and does not endorse templates. The interface is from [openfour-docs](https://github.com/four-meme-community/openfour-docs) (commit `079a45e`).

The creator fixes two values when the token is made: a community address and the voting time (10 minutes to 7 days).

## A round

1. Anyone calls `startRound` (the pot must hold 0.01 BNB).
2. Holders lock tokens and call `vote` with a sealed ballot and 0.0004 BNB, the fee for opening it. The locked amount is the weight.
3. Five minutes after voting ends, drand publishes the key for the round. Anyone brings it with `light`, once.
4. Anyone calls `open` for any ballots and earns their fees. About four fit in one transaction.
5. Anyone calls `settle` as soon as the ballots still closed could not change the result.

`unlock` returns the tokens 15 minutes after voting ends, opened or not. If the result did not need your ballot, `takeBack` returns its fee.

| Option | What happens to the pot |
| --- | --- |
| Keep | stays for the next round |
| Buy and burn | bought back on the pool in small slices and sent to the dead address |
| Holders | paid to holders with the token's `manualFundHolderRewards` |
| Community | sent to the community address |

Below a quorum (votes of 1% of the supply that is not at the dead address) the pot is kept. An exact tie is decided by drand's key, which nobody knew while ballots could still be cast.

There is no owner, no upgrade, no way to the pot except the vote, and no free-form call. The creator chooses the community address, once.

## The sealed ballot

It uses drand's `evmnet` beacon: BN254, a new key every 3 seconds. Every key is a signature `S = s*H(round)`, and drand's public key is `P = s*G2`.

- To seal, the browser takes a random secret `r` and computes `U = r*G2` and `K = e(H(round), P)^r`. The ballot is `U` and `c = choice XOR mask`, where the mask is two bits of `keccak256(K, context)`.
- To open, anyone computes `K = e(S, U)`. It is the same number, and it needs nothing from the voter.
- `context` holds the chain, the vault, the round and the voter. A copied ballot therefore says something random for the copier.

`vote` checks that `U` is a point of the right group and not zero, and that `c` is 0 to 3. That is all there is to check: **every ballot that is accepted opens to exactly one choice**. There is no damaged ballot, no proof that can fail and nothing for the voter to hold back.

The precompile at `0x08` only says whether pairings multiply to one. [`Pairing.sol`](src/Pairing.sol) computes the full result in the contract. [`Seal.sol`](src/Seal.sol) computes `H(round)` and checks drand's key. [`lib/seal.js`](lib/seal.js) is the browser side.

## Who could cheat, and how

| Who | What they try | What happens |
| --- | --- | --- |
| A voter | hides a ballot after seeing the others | Anyone opens it. A ballot that could change the result holds the result back until it is open |
| A voter | seals two opposite ballots from two wallets, to pick one later | Both open, both count |
| A voter | sends a damaged ballot | `vote` refuses it, or it opens as one of the four choices |
| A voter | splits tokens into hundreds of ballots, so that opening costs too much | Each ballot has paid for its own opening, at up to 0.1 gwei |
| A watcher | copies someone's ballot | The copy says something else (or the same, by a 1 in 4 chance) |
| Anyone | brings a wrong key, or claims a wrong choice | Refused. The contract works both out itself |
| The caller of `settle` | settles too early, or picks the moment | Refused while closed ballots could change the result. After that every moment gives the same result |
| The token's creator, or us | takes the pot | No function does it. The creator's community address gets the pot only if the vote says so |

What is **not** solved:

- **drand.** If a threshold of its members made a key early together, they could read the ballots early. If drand stopped, the pot would stay and the tokens would come back.
- **Who voted.** Addresses and weights are public from the start, choices after opening.
- **Bought votes.** A voter can prove a choice to a buyer. A large holder, or someone who borrows tokens for the vote, decides.
- **Blocked openings.** Someone who fills every block can delay the result but not redirect the pot. After 30 days without enough openings the pot stays for the next round.
- **A chain that stops.** If BNB Chain halted at the end of a vote for more than 5 minutes, a dishonest block producer could add ballots with an old timestamp after the key is public.
- **Gas above 0.1 gwei.** Then the fee no longer covers an opening, and someone who cares about the result has to pay the rest.
- **BN254** has a smaller security margin (roughly 100 bits) than the curve of drand's main beacon. That is enough for a vote that is secret for days, not for secrets that must last.
- **A buy-back** takes its minimum from the pool's average price since the last buy (30 minutes to 1 day), less 4%. If the price fell in that time, a trader can gain more than 4%. One buy spends at most 1% of the pool and at most 0.5 BNB.

## Other limits

- A payment that fails (the community address needs more than 50,000 gas, or the token refuses) leaves the pot for the next round.
- If no buy-back works for 30 days, `releaseBurn` moves its money back into the pot.
- Anyone can start a round when few people watch. The quorum is the only guard.
- Holder rewards earned by locked tokens can come back into the pot.
- The pairing code is new and was written with AI tools. It agrees with noble-curves on the vectors below, which is not an audit.

## Tests

Needs Foundry and Node.

```
npm ci && npm ci --prefix ../engine
npm test
KIT=<openfour-docs>/developer/fork-deploy npm run round
```

| Run | What it shows |
| --- | --- |
| `Seal.t.sol`, 7 tests | The pairing equals noble-curves on 100 inputs, `H(round)` on 100 rounds, and a real drand key opens 12 real ballots. Points off the curve, outside the group, zero or written another way are refused |
| `SlowFuse.t.sol`, 31 tests | The table of cheats above, ties, early results, fees, locks, failed payments, buy-backs. Token and pool are stand-ins here |
| `Edges.t.sol`, 9 tests | Exact borders, calls from inside a payment, what the log says. Written for what `mutate.py` first got past |
| `Invariant.t.sol`, 4 rules | 16,384 random calls each |
| `seal.test.js`, 6 tests | The browser side |
| `scripts/mutate.py` | 160 small changes to the contracts, one at a time: the tests catch 153, the other 7 cannot change a result (listed in the script with the reason) |

The invariants, over random calls in any order: BNB leaves only by a decided option or as an opening fee, the fees held are those of the closed ballots, locked tokens are present, and the count is what the voters chose.

`npm run round` is the whole life of a token on a local copy of chain 97. It deploys a new OpenFour set with its `fork-deploy` kit, creates a tax token with this vault, buys it to the pool, runs one round with eight wallets, settles, buys back and burns, and returns the tokens. Not real there: balances, the clock, and drand's key, because drand has not signed the future yet (a test key does). All eight wallets follow a script, so it tests the machine, not a crowd. It changes two things in its copy of the kit: the token pays holders too (80/20, 5% tax), and how the RPC client polls.

## Gas (local copy of chain 97, with OpenFour's token)

| Step | Gas |
| --- | --- |
| deploy the template, once | 5.1 M |
| start a round | 113,000 |
| approve and vote | 49,000 + about 350,000 |
| bring drand's key, once a round | 206,000 |
| open one ballot | 3.9 M (four: 15.6 M) |
| settle | 151,000 |
| one buy-back | 323,000 |
| unlock | 222,000, sometimes 580,000 when the tax token does its own work |

At 0.1 gwei, opening a ballot costs about 0.00039 BNB.

## Not tested

- four.meme's create page reading `moduleEncodeSchema`.
- This version on a public network. [The first version](https://github.com/rainhardus-cmd/one-bullet-one-meme/tree/882547c/openfour#trial-on-the-public-testnet) ran there on 28 December 2026 with one voter and a stand-in token.

MIT.

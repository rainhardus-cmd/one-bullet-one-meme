# Slow Fuse

The contract is called `SealedRoyalty`; Slow Fuse is the name of the module.

Private moves, public memes. Holders of a meme token decide what happens to its royalty by sealed
vote. Nobody can read a choice while voting is open. After that, anyone can open every honest vote
on chain and check the result.

Not audited, not on mainnet. Tested with OpenFour's own kit on a local copy of BNB testnet; [one round](#trial-on-the-public-testnet) ran on the public testnet with a stand-in token.

## Where it attaches to OpenFour

OpenFour's "Unverified Royalty" lets a tax token name its own tax vault template. `ForwardVault`
clones the template and passes it the founder share of the tax, keeping about 6% for the template
author. `SealedRoyalty` is such a template and names no author, so it receives everything.

It works for a TaxToken with a founder share and WBNB as the quote. OpenFour labels this path
unaudited and does not endorse templates. The interface is from
[openfour-docs](https://github.com/four-meme-community/openfour-docs) (commit `079a45e`).

The creator fixes three values when the token is made: a community address, the voting time
(10 minutes to 7 days) and the opening time (1 hour to 7 days).

## A round

1. Anyone calls `startRound` (the pot must hold 0.01 BNB) and pays for the random number.
2. Holders lock tokens and call `vote` with a sealed envelope. The locked amount is the weight.
3. 15 minutes after voting closes, drand publishes round R. Anyone calls `open` for any vote.
4. After the opening time, anyone calls `settle`.

| Option | What happens to the pot |
| --- | --- |
| Keep | stays for the next round |
| Buy and burn | bought back on the pool in small slices and sent to the dead address |
| Holders | paid to holders with the token's `manualFundHolderRewards` |
| Community | sent to the community address |

Below a quorum (1% of the supply that is not at the dead address) the pot is kept. A tie is decided
by the Chainlink VRF number of the round if someone called the engine's `draw` in time (about 13
minutes after voting closes), otherwise the pot is kept.

There is no owner, no upgrade, no withdrawal of the pot and no free-form call.

## How the contract trusts the result

[SealDrawEngine](../engine) holds the schedule, publishes the envelopes and supplies the
random number. It does not open envelopes. `SealedRoyalty` counts them itself:

- `sigma` is computed off chain from the envelope and drand's signature for round R.
- The contract turns `sigma` back into the message and checks that the first part of the envelope
  matches it (one BLS12-381 multiplication, the EIP-2537 precompile). A wrong `sigma` reverts, and
  so nobody has to be trusted to report a result. There is no bond and no challenge.

## What a cheater can still do

- **Choose late whether a vote counts.** The contract does not check the middle part of an envelope
  (that needs a pairing result, which the precompiles do not return). A voter can break it on
  purpose. Then only that voter can open it, or leave it closed, after seeing the other votes. With
  tokens split over several such votes, the voter can pick which side gets them at the end. The
  voter cannot change what an envelope says. Tokens of an unopened vote stay locked for 30 days.
- **Keep votes from being opened** by filling blocks for the whole opening time (1 hour or more).
  An honest voter whose vote is not opened also waits 30 days.
- **Buy weight.** A large holder or a borrower of tokens decides. Weights are public.
- **Start a round when few people watch.** The quorum is the only guard.
- **Take some value from a buy-back.** The minimum output comes from the pool's average price since
  the last buy (30 minutes to 1 day), less 4%. If the price fell in that time, a trader can gain
  more than 4%. One buy spends at most 1% of the pool and at most 0.5 BNB.

## Other limits

- Money set aside for buy and burn has no way back. If the pool stops working, it stays.
- Unused random number budget goes to the pot, not back to the person who started the round.
- A voter who also sends the engine a different envelope makes the engine's list differ from the
  counted one. Only that voter can do it, and the counted vote is the one in this contract.
- The community address must accept the payment within 50,000 gas, or the pot stays.
- Holder rewards earned by locked tokens can come back into the pot.
- The engine's own checker does not count these votes. The tally is on chain.

## Tests

Needs Foundry and the packages of `../engine` (`npm ci` there).

```
npm test
KIT=<openfour-docs>/developer/fork-deploy npm run test:fork
```

| Run | Real | Mocked |
| --- | --- | --- |
| `forge test`: 20 unit tests, 2 invariants | SealedRoyalty, SealDrawEngine code, precompile | token, pool, router, VRF |
| `node --test`: 3 tests | tlock-js envelopes, a drand signature | none |
| Fork run of chain 97, 4 rounds | deployed engine, VRF request, PancakeSwap V2, OpenFour | see below |

The invariants check that BNB leaves only by a decided option and that locked tokens are present.

The fork run deploys a new OpenFour set with its `fork-deploy` kit, creates a tax token with this
vault, buys it to the pool and runs four rounds that use all three paying options. Mocked there:
balances, the clock, the VRF answer, and `sigma`, which comes from the sealer because drand has no
signature for a future time. The script also changes two things in its scratch copy of the kit: the
token pays holders too (80/20, 5% tax), and the RPC client does not cache the nonce.

## Gas (fork runs)

| Step | Gas |
| --- | --- |
| deploy template, once | 3.24 M |
| start a round | 325,000 |
| approve + vote | 49,000 + 157,000 |
| open one vote | 79,000 |
| settle | 59,000 to 92,000 |
| one buy-back | 316,000 |
| unlock | up to 595,000 (the tax token does its own work on the transfer) |

## A testnet trial

The public testnet OpenFour accepts new tokens only with its own signer's approval, so a trial
uses a set made by `fork-deploy`: 50 transactions in the fork run. Then, for one round with two
voters:

- creator: deploy the template, create the token, buy to the pool (3 transactions),
- creator: send each voter tokens and gas money (4),
- voters: approve, vote, unlock (3 each), plus one envelope signature each,
- anyone: start, open twice, settle (4), and one more for a buy-back.

That is 50 + 17 = 67 transactions and 2 message signatures, one more for a buy-back and one for
`draw` on a tie. A round takes at least 85 minutes: 10 voting, 15 waiting, 60 opening.

To open the votes, `scripts/open.js` has `openAll(royalty, round, drandSignature)`.

## Trial on the public testnet

[`trial/`](trial/) is a click-through page for one round with one wallet. It uses the same vault code and
the live engine, with a stand-in token: OpenFour is not part of that run.

It ran on the public testnet on 28 December 2026, one round from start to end, with drand's live signature:

| Step | UTC | Transaction | Gas |
| --- | --- | --- | --- |
| Set up | 14:24 | [`0x45e77d64`](https://testnet.bscscan.com/tx/0x45e77d6458a8375ea34d95cf95ec4a07fe4135970aeb584d3e85a4a06a124c3b) | 3,714,351 |
| Start | 14:24 | [`0xd7293152`](https://testnet.bscscan.com/tx/0xd72931529dbd2e4b47abe59666cfa41a8585a673fcb5ca7777ac6e67aa9c1d86) | 333,831 |
| Sealed vote | 14:25 | [`0x2ce2fed4`](https://testnet.bscscan.com/tx/0x2ce2fed478b44728b2abd8edebf13cc5fa6416769b2811966d71b8a825e16db5) | 261,427 |
| Opened on chain | 14:51 | [`0x5a29ca71`](https://testnet.bscscan.com/tx/0x5a29ca719194c7a3d4649d97270ab9a222cc421965e0dcc5b9a25d385252ff99) | 96,033 |
| Settled, pot paid | 17:01 | [`0x618bd04d`](https://testnet.bscscan.com/tx/0x618bd04d118496a628f0b95022aec3e93f8d4225b30f840834f5eed89cd9ecb4) | 56,834 |

One person and one wallet, so it shows that the steps work, not that a crowd used it. To check it:
`node trial/check.js 0x45e77d6458a8375ea34d95cf95ec4a07fe4135970aeb584d3e85a4a06a124c3b` (ten checks, verdict OK).

## Six voters, two of them cheating

[`crowd/`](crowd/) runs a round with six wallets from one confirmation: four honest votes with different weights, one
envelope damaged on purpose and one copied from another voter. The whole page passes on a local copy of BNB testnet.
It has not run on the public testnet yet. All six wallets belong to one person and follow a script, so it tests the
machine, not a crowd.

## Not tested

- four.meme's create page reading `moduleEncodeSchema`.
- A round on a public network with OpenFour's own token and vault, or with more than one voter.

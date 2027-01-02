# One Bullet. One Meme.

[![Tests](https://github.com/rainhardus-cmd/one-bullet-one-meme/actions/workflows/test.yml/badge.svg)](https://github.com/rainhardus-cmd/one-bullet-one-meme/actions/workflows/test.yml)

**One entry, one engine: Slow Fuse.** A game gave the entry its name. Slow Fuse is the engine for the secret votes, and it is what we built for this track.

**A meme token's holders vote in secret on its royalty. When the fuse burns down every ballot opens, so nobody can hide theirs. No ballot carries a name, and the more honest voters there are, the better they hide you.**

Four minutes, no wallet:

1. **[Name a coin](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/today.html)** and vote. In a simulation on today's BNB Chain, 20 seconds, it is launched through four.meme's deployed contracts, traded on PancakeSwap, and its royalty goes where your secret vote says. Nothing is sent.
2. **[Vote in secret](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/)**, then refuse to open your ballot. It opens anyway, and it does not say that it was yours.
3. **[Cheat the count](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/lie.html)**. Change one of 32 real ballots from BNB testnet, and the contract opens that ballot in front of you. Then type any nonsense as your ballot: it is refused, or it opens anyway.
4. **[Be the spy](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/hidden.html)**. See how well a crowd hides one voter, and when it does not.

Then [cast a real ballot](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html) on BNB testnet. It opens about five minutes later. No ballot says whose it is, but so far most seats are ours, and the robot that carries your ballot could connect it with your seat. The page says both. Tick one box, and a friend or another device carries your sealed ballot instead, by link and without a wallet.

Entry *One Bullet. One Meme.*, named after [a duel](https://rainhardus-cmd.github.io/one-bullet-one-meme/) in which a gang votes in secret which chamber to load. It is for the BNB Privacy Hackathon, Four.meme track "Private Moves, Public Memes". Built by one person with AI coding tools. BNB testnet only, not audited.

Tested with 79 contract tests and 27 for the browser and the watcher. We also broke the contracts in 229 small ways: the tests catch 224, and the other 5 change nothing. On testnet [a false count was caught after four seconds](https://testnet.bscscan.com/tx/0xd2852289c2a777ac08c20347e7bab8709ef066f213dabe1b20ae27b7716d8cc8). [All the evidence](#what-you-can-check).

<img src="openfour/demo/dudebomb.svg" alt="DudeBomb, a cartoon bomb" width="84" align="left">

**Hosted by DudeBomb**, a dud that never goes off. When the fuse is gone, every ballot opens. It is our mascot, from [our own meme coin](https://dudebomb.pages.dev/).
<br clear="left">

## The problem

A four.meme token earns a royalty on its trades. What to do with that money (keep it, buy back and burn, pay holders, fund the community) is argued in the open. Whoever sees the count can trade ahead of it, copy it, or wait and vote last.

How much money is that? We read every royalty coin of four.meme that reached PancakeSwap V2 and trades against BNB. By 31 December 2026, 827 of them had paid **21,637 BNB** to the address that gets their royalty, and 706 of those 827 pay one ordinary wallet, and whoever holds its key decides. [Look up a coin](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/coins.html), or see [how it was counted](openfour/README.md#who-gets-the-royalty-today).

Sealed votes fix half of that. In the usual design each voter comes back to open their own ballot. A voter who sees they are losing just does not come back. With tokens in two wallets, they seal two opposite ballots and open only the one that suits them.

## What Slow Fuse does

1. **Take a seat.** Holders lock tokens for seats, one vote each, and only so many for one wallet. The secret of a seat stays in the browser.
2. **Seal.** The browser locks the choice to a future moment of [drand](https://drand.love), a public clock run by many organisations (its `evmnet` chain: BN254, every 3 seconds; the contract checks its signature), and proves with [Semaphore](https://semaphore.pse.dev) that the ballot comes from one of all seats, without saying which. Anybody can carry it to the chain.
3. **Wait.** Nobody can read a choice before that moment: not us, not the token's creator, not the validators. Only enough of drand's members together could make the key early.
4. **Open.** drand publishes one key. With it, anyone can open any ballot. The voter is not asked.
5. **Settle.** Somebody claims the count with a deposit. If one ballot is counted wrong, anyone can have the contract open that ballot, and takes half the deposit. Otherwise the creator gets the part fixed at the launch, at most half, and the rest goes where the vote says. Without a vote the creator gets nothing.

It plugs into four.meme's OpenFour as a tax vault template (OpenFour calls every outside template "Unverified Royalty"): a new token names it, and its royalty flows in. No owner, no upgrade, and no way to the pot except the vote. **Newest:** the creator's part and the limit for each wallet. You can try both in [Your coin](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/today.html). The live vote on testnet still runs [the version before them](https://github.com/rainhardus-cmd/one-bullet-one-meme/tree/ca00075/openfour/hidden/src). That template has [verified source](https://repo.sourcify.dev/97/0x4df2dc026179E5dF01CB3185AAE7033BdEB6a90c), and every vault is a small clone that runs that code.

## What you can check

| Claim | Check |
| --- | --- |
| A real royalty is voted on | On 2 January 2027 we [traded](https://testnet.bscscan.com/tx/0xfe3a192aab5b5deb2cb831616933f744d6a3d065f4cdf9003e26e98fc2bfa20d) the token on PancakeSwap until its own tax [had filled the pot](https://testnet.bscscan.com/tx/0xfbe3b4d00f7d76152b3fdd0c5beb47737f1e88a8af1d56bc616a8d6645ea770f), 0.0022 BNB, with no top-up. Then 32 sealed ballots from 32 seats, [the count](https://testnet.bscscan.com/tx/0x3312866d3edf698530f3fd285ef12d89a19945a47785e9639700b0496028d64a), 4 keep, 9 burn, 6 holders, 13 community, and [the whole pot goes to the community](https://testnet.bscscan.com/tx/0x4d51bdfa0e67de1409c8afc6efe291224c0439dd40e42d1786965d7c60ef0213). The traders and voters were ours |
| All four results are real | On testnet, each after a sealed vote: the pot [stays](https://testnet.bscscan.com/tx/0x46395cd5327f1389fd47c13a139ea35ab1c6ca389c7c047e2666bacac9171b49), it [buys and burns](https://testnet.bscscan.com/tx/0x160ca81c671bbd8fede888b0096d5656d12b37ac37786be39ca4bb2993a99373), it goes [to the holders](https://testnet.bscscan.com/tx/0x4589a6c9b16ad25b767391a1ed270f3d724c048093ebce2d28f50ba73ad9bb7c), and [to the community](https://testnet.bscscan.com/tx/0x4d51bdfa0e67de1409c8afc6efe291224c0439dd40e42d1786965d7c60ef0213). All voters were ours |
| A wrong count is caught, without our server | On 2 January 2027: 32 sealed ballots from 32 seats, and, on purpose, [a count with one single ballot changed](https://testnet.bscscan.com/tx/0x7ae5a2f4de9642f3598a84577b0f637b0eb8259229b99c6e75bd94faf70f2269). [`scripts/watch.js`](openfour/hidden/scripts/watch.js), a program that anybody can run, found it from public data. Four seconds later the vault [had opened that ballot itself](https://testnet.bscscan.com/tx/0xd2852289c2a777ac08c20347e7bab8709ef066f213dabe1b20ae27b7716d8cc8), and the 0.05 BNB bond was gone. The program then brought [the right count](https://testnet.bscscan.com/tx/0x3202bcceeb3e51a03856cc30b2209a9d26a6acf7f4da0070b1986d7f3ea849c7) and [the result](https://testnet.bscscan.com/tx/0x6ab3e7be875315f701d8a60fc6f3d3fc83579e14ebf665a2c58064e42240576f). Our robot had no part in it. All wallets were ours |
| It works in the OpenFour that runs on BNB Chain today | [In your browser](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/today.html), or for all four results with `npm run verify:today` in `openfour/hidden` (half a minute, no Foundry, no wallet): a public node plays launch, trades, vote, a caught lie and payout on the chain's own state of some minutes ago. "Save the request" gives you the exact question, to ask any other node. The other voters, the play money, our contract's code and four.meme's signature for a new token exist only in that answer. |
| Catching a lie pays | To dispute a count takes 4.64 million gas, 0.00023 BNB at the usual 0.05 gwei, and earns half the deposit, at least 0.025 BNB: a hundred times as much. A ballot takes 0.4 million gas, 0.00002 BNB. [All gas numbers](openfour/hidden/README.md#gas) |
| The same on a copy of the chain | `cd openfour/hidden && npm ci && npm run verify:mainnet-fork` copies BNB Chain to your computer and uses OpenFour's deployed Core, "Royalty" preset and `ForwardVault`: a token is made, raises 18 BNB, goes to PancakeSwap and pays 1.77 BNB of royalty from trades. 16 sealed ballots, drand's real key, all four results, and a false count that is caught. Only four.meme's signature for a new token is replaced. [For OpenFour's reviewers and for creators](openfour/hidden/OPENFOUR.md) |
| The live vote uses OpenFour's code too | The token on testnet was made with [OpenFour's kit](openfour/hidden/OPENFOUR.md#what-the-live-vote-on-testnet-runs-on). Its `ForwardVault`, byte for byte the one in use on mainnet, made our vault, bound it and [paid it the first royalty](https://testnet.bscscan.com/tx/0xf27fc764a40836c6e8332945d2e31df7cb19c5ae40fb83a4d694367788a222d5) |
| All of this is on the chain | `cd openfour/hidden && npm ci && npm run verify:testnet` reads the rounds from public nodes, gets the keys from drand, opens every ballot itself and compares. Read only, a few seconds |
| The crowd has a minimum | Fewer than 16 seats, and the vault neither starts a round nor takes a ballot: [the rule](openfour/hidden/src/SlowFuse.sol) and [its tests](openfour/hidden/test/SlowFuse.t.sol). The [vault in use](https://testnet.bscscan.com/address/0x435057315A46d790e7b6485f93B50b4D7A5Ac888) has it, and so had [the one before](https://testnet.bscscan.com/address/0x3b012029d0fa27A29e4aAAd3581E6DfE0c8D4051), where both rounds above ran |
| A ballot cannot be damaged | [Type any nonsense](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/lie.html#break). The deployed contract code refuses it, or opens it to one of the four choices, live. [Bad points are refused](openfour/hidden/test/Seal.t.sol), [points made of 40 texts all open](openfour/hidden/test/scribble.test.js) |
| The sealing is real | [The one-minute page](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/) seals 16 ballots to a drand round about 20 seconds ahead and opens them with drand's live key |
| The contract reads what was sealed | 79 contract tests, 22 for the browser side and 5 for the watcher, with real proofs and a real drand key, [in `openfour/hidden/test/`](openfour/hidden/README.md#tests) |
| The tests would notice a mistake | [`scripts/mutate.py`](openfour/hidden/scripts/mutate.py) breaks the contracts in 229 small ways, one at a time. The tests catch 224. The other 5 change nothing that matters, and the script says why for each |
| Strangers can take part | [Vote live](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html): the browser makes the seat, the seal and the proof, and a small robot pays with test tokens. The page checks seats, clock and count on the chain itself, so the robot cannot read a ballot early or fake a result |
| The version before it ran a whole round too | It hid the choices but not the voters. [Check that round](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/real.html) of 30 December 2026 in your browser, or [read about it](openfour/README.md): eight wallets, all ours, from the seal to the buy-back |

## Who sees what

| | Before drand's key | After it |
| --- | --- | --- |
| The choices | nobody | everybody, without names |
| Which seat cast which ballot | the voter's own browser | the same. The ballot says only that it comes from one of the seats. Whoever carries it, or holds most of the seats, can know or guess more: [the details](openfour/hidden/README.md#who-sees-what) |
| Who took a seat, and how many ballots there are | everybody | everybody |

## Who could attack it

| Attack | What happens |
| --- | --- |
| Hide a losing ballot, or open only one of two | Impossible: every accepted ballot opens without its voter |
| Vote twice with one seat | Refused: the second ballot has the same nullifier |
| The relayer changes a ballot, or keeps it for a later round | Refused: the proof covers the ballot, the vault and the round. It can be slow or drop a ballot. The voter sees that it is missing and can send it from any wallet until voting closes |
| Copy somebody's sealed ballot, or change a bit of it | A changed one is refused, because the seat's proof signs the ballot. A copy from another seat says something random: [the seal, exactly](openfour/hidden/README.md#the-seal-exactly) |
| Claim a wrong count | One watcher has the contract open one ballot and takes half the deposit. [Anybody can be one](openfour/hidden/README.md#be-a-watcher), with one command and without us. **If nobody watches for the whole window, a wrong count stands** |
| Work out who voted what in a small crowd | **Limited, and measured.** Under 16 seats the vault takes no ballot. It counts seats, not people, so what matters is how many are honest. A spy who sees the open result and guesses the most common choice is right about you in 56% of rounds among 3 honest seats, and in 38% among 16, if all four choices are equally popular; without the result it is 25%. If all ballots agree, every voter's choice is known. [Be the spy](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/hidden.html) and try it |
| Link a ballot by its time or its sender | The chain shows the relayer. **The relayer's server could see where a ballot came from**, unless another device or a friend carries the sealed ballot, which the page offers by link. In a round with few visitors the time alone can still tell |
| Buy many seats, or buy votes | **Not prevented.** A wallet can hold only so many seats, fixed at the launch; [our validator](openfour/hidden/OPENFOUR.md#a-validator-for-a-preset-of-its-own) allows at most 2%. That makes it dearer and easier to see, no more: somebody with many wallets still gets many seats. Large holders still count for more than small ones |
| The creator takes more than agreed | The part is fixed at the launch, at most half, and paid only after a vote that counted. Money that stays in the pot is not shared twice ([11 tests](openfour/hidden/test/Creator.t.sol), and a rule that holds for random calls in any order) |
| Trade ahead of the result | Before drand's key nobody can read the result. They can only guess, as about any vote. Somebody who holds most of the seats can guess well. After it the result is public, and a buy-back could be expected. So it is split into slices of at most 1% of the pool, each with a minimum price from the pool's average. That makes it small, not invisible |
| drand stops | No count for 30 days ends the round, and the pot stays for the next one |

[How it works in detail, all attacks and limits](openfour/hidden/README.md)

## Why nobody can hide a ballot

The common time-lock format (drand's tlock) carries a part that a contract cannot check while it is sealed. A voter can damage it on purpose, and that shows only after the deadline. Then a vote has to drop the ballot, or let its voter explain it late, when the result is known. Our [first version](https://github.com/rainhardus-cmd/one-bullet-one-meme/tree/882547c/openfour#what-a-cheater-can-still-do) had that hole too.

Here a ballot is only a point on a curve and a number from 0 to 3. Every such pair opens to exactly one choice, so **a ballot that cannot be opened does not exist**. To read it the contract needs the full result of a BN254 pairing, and the chain's precompile only answers yes or no. So the contract can compute the pairing itself, for about 4.6 million gas together with everything around it (4,637,802 when we tried it). It does so only when somebody shows that a count is wrong; counting up to 128 honest ballots costs less than 400,000 gas together.

### Compared with other ways to vote

| | Must voters come back? | Can a voter spoil a ballot and decide later? | Who could read ballots early? | Is a single ballot readable in the end? |
| --- | --- | --- | --- | --- |
| Commit and reveal | yes | yes, by not coming back | nobody | yes, usually with the voter's address |
| Usual time-lock (tlock) | no | a damaged ballot shows only after the deadline | enough of drand's members together | yes |
| A coordinator who counts (as in MACI) | no | no | the coordinator | only by the coordinator |
| Encrypted sums (FHE) | no | no | enough of the key holders together | not if the key holders open only the sum: better than here |
| **Slow Fuse** | no | **no** | enough of drand's members together | yes, without a name |

## What stays public, and what you trust

- **Public:** who takes a seat and how many, when a ballot arrives, and in the end what every ballot says. Not public: whose it is. You are hidden among the seats, so few seats hide little. Some seats in the live vote are ours.
- **You trust** that a threshold of drand's members do not make a key early together, that one honest watcher checks each count, Semaphore's setup, and that the page you use is the published one. Our robot carries your ballot, so it could note where it came from. It is written not to. Or hand your sealed ballot to another device or a friend with a link, or send it from any wallet: then the robot does not get both from one place.
- **Not solved:** buying votes, and large holders. A voter who gives away the secret can prove a choice to a buyer.

## Also here

| | |
| --- | --- |
| [The duel](https://rainhardus-cmd.github.io/one-bullet-one-meme/) | A two-minute western duel between two meme coins, played with sealed picks. The playful way in: [about it](DUEL.md) |
| [`engine/`](engine/README.md) | The draw engine behind the duel: sealed picks plus one Chainlink VRF number. [Live on BNB testnet](engine/testnet/README.md) with verified source, and a real match that [anyone can check](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) in the browser |
| [Slow Fuse video (1:44)](https://youtu.be/GVt6LgZfCF4) | The vote: why, how, and a round on testnet. Made before the vote also hid the voter |
| [Duel video (2:26)](https://youtu.be/mxaGcNQ3dEw) | The duel and the engine. Made before the current Slow Fuse |

Earlier work: DudeBomb and its meme coin DUDEBOMB on BNB testnet. That coin has a vault of its own, which draws at random every day and does not use these votes. Its code is not part of this entry. New here: Slow Fuse, the draw engine, the verifier and the duel.

We are not affiliated with four.meme, and OpenFour has not reviewed the template.

MIT. Free for anyone.

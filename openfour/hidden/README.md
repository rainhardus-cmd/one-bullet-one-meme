# Slow Fuse 3: a vote that hides who voted what

Holders of a meme token decide by sealed vote what happens to its royalty. Before drand's key nobody can read a ballot. After it everybody can count all of them, and no ballot says whose it is. [Who could still find out](#who-sees-what).

On BNB testnet since 2 January 2027: [cast a ballot](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html), without a wallet. Not audited, not on mainnet. How it attaches to OpenFour, the sealing and the four options are the same as in [version 2](../README.md).

**Newest:** the creator can keep a part, paid only after a vote, and a wallet can hold only so many seats. The live vote on testnet still runs [the source before that](https://github.com/rainhardus-cmd/one-bullet-one-meme/tree/ca00075/openfour/hidden/src). The ballots are the same.

Versions: **Slow Fuse 3**, described here, hides who voted. Slow Fuse 2, of 30 December, hid only the choices until the end, and opened every ballot on the chain. Where nothing else is said, "Slow Fuse" means this one.

## Who sees what

| | Before drand's key | After it |
| --- | --- | --- |
| Everybody, on the chain | how many seats, how many ballots | also what each ballot says, and the result |
| Which seat cast a ballot | the ballot does not say | the ballot does not say: one of all seats |
| The voter's own browser | which ballot is its own | the same |
| The sender of a ballot (our robot on the page) | the sealed ballot, and where it came from | also what it says. Our robot is written not to keep a note. Whoever does not want to trust that lets another device, a friend or any wallet send the sealed ballot |
| The token's creator, and we | no more than everybody | the same, but whoever holds seats can leave them out when guessing. In the live vote the first 34 are ours |

## What changes

| | Slow Fuse 2 | Slow Fuse 3 |
|---|---|---|
| Who cast a ballot | public | hidden: one of all seats |
| Whether a holder voted at all | public | hidden |
| The choice, before drand's round | hidden | hidden |
| The choice, afterwards | public, with the voter's address | public, without a voter |
| Opening | 3.9M gas for each ballot | one cheap claim for the whole round; the pairing runs only to show that a claim is wrong |

## Seats

One vote = one seat. A seat costs a fixed number of tokens: supply / `seats` (a template parameter, 100 to 4000), fixed when the first seat is taken. A holder may take several seats; each has its own secret and casts its own ballot. One address holds at most `maxSeats` at a time, fixed when the token is made. The contract cannot know whether two addresses are one person, so this only makes many seats dearer and easier to see.

- `join(fresh[])` locks the tokens and puts each Semaphore identity commitment into a Merkle tree kept by the vault: fixed depth 12, Poseidon (the library deployed at 0x3333333C… on BNB Chain), empty leaves 0. Duplicate, zero and out-of-field commitments are refused, and so is a token that arrives with a fee taken off.
- `leave(indices[])`, seat owner only: clears the leaves, returns the tokens at once, the places are used again.
- Joining and leaving work at any time except while a round is voting. So all ballots of a round prove against one and the same list: a ballot does not show when its seat was taken or when its proof was made.
- A round needs 16 seats, when it starts and again at each ballot (`MIN_SEATS`). If too many leave in between, no ballot is taken and the pot stays, rather than that somebody votes in the open. It counts seats, not people: the vault cannot know whether 15 of them are one holder's.
- `startRound()` leaves votePeriod / 3 for taking seats before the voting starts, so nobody can take a few, start a round and be alone in it.

## The creator's part

`creatorBps`, 0 to 5000 (half), and the creator's address are fixed when the token is made, and nobody can change them.

- The part is taken in `settle()`, and only if enough ballots were cast and a count stands. Too few ballots, or nobody who counts: the creator gets nothing now, and the money waits for the next vote.
- It is a part of new money only. What an earlier round left in the pot, or a burn gave back, was shared before (`shared`).
- It does not depend on which option wins, so the creator earns nothing by steering the vote.
- If the creator's address refuses the money, the holders decide about it too.

So a creator who wants to be paid needs holders who vote.

## Ballot

`vote(n, u, c, nullifier, proof)`, sent by ANYONE (a relayer, a friend, a fresh wallet).

- Semaphore v4 Groth16 proof (their ceremony and verifier, depth 12). Scope = keccak(kind, chain, vault, n). Message = keccak(u, c). Both are hashed into the field as Semaphore does. So: one ballot for each seat and round, a relayer cannot change it, and a ballot delayed into another round is refused.
- The ballot is sealed as before: U = r·G2 on BN254, c in 0..3, choice = c XOR 2 bits of keccak(e(signature, U), context). Context = keccak(scope, nullifier): a copied U under another nullifier says something random.
- The vault stores keccak(u, c, nullifier) at the next index and emits everything.

Every accepted pair (U, c) still opens to exactly one choice, so a voter still cannot hide or damage a ballot.

## The seal, exactly

No new primitive: it is Boneh-Franklin's basic encryption to a future drand signature, used for two bits. What is unusual is that nothing else is sent, so there is nothing to damage.

| | |
| --- | --- |
| drand, for round R | key P = s·G2, and at that time the signature S = s·H(R) |
| The voter | picks a random r, sends U = r·G2 and c = choice XOR mask |
| mask | the last 2 bits of keccak(K, context), K = e(H(R), P)^r |
| context | keccak(keccak(kind, chain, vault, n), nullifier) |
| Everybody, later | K = e(S, U), the same number. Choice = c XOR mask |

- **What the vault checks before it takes a ballot.** c is 0 to 3. U is not zero, lies on the curve and in the right subgroup: the pairing precompile refuses everything else ([`isPoint`](src/Seal.sol), `test_badPointsAreRefused`). That is all a ballot needs to open.
- **Changing somebody's ballot.** To flip a bit of c, or to replace U, is easy to compute. But the seat's proof signs keccak(U, c), so the vault refuses the changed one. `test_aChangedBallotIsRefused` changes each number of a real ballot and proof in turn.
- **Copying somebody's ballot, changed or not.** The copier needs a seat and a proof, and so has another nullifier, another context and another mask. The copy says something the copier cannot choose or foresee: the same as the original in one case of four, as a blind guess would. [`seal.test.js`](test/seal.test.js): "for another seat, vault, round or chain a ballot is unrelated".
- **What it rests on.** The bilinear Diffie-Hellman assumption on BN254, about 100 bits, keccak as a random function, and fewer than drand's threshold of members working together. We have no formal proof and no outside review of this code yet.

## Counting

1. `light(n, signature)`: drand's key, checked with one pairing check.
2. `claim(n, options)`: two bits for each ballot, packed, with a bond (a twentieth of the pot, at least 0.05 BNB, without an upper limit). The contract counts the four options from the bits.
3. For votePeriod / 3, at least 3 minutes: `refute(n, i, ballot, options)`. The contract opens ballot i itself with the full pairing (4.6 M gas in all). If the claim said something else, it is void, half the bond goes to the sender and half into the pot, and anybody can claim again.
4. `settle()` after that window: most ballots win, exact ties are decided by drand's signature, the bond goes back. Below the quorum (1% of the seats that the supply allows) the pot stays, and no claim is needed.
5. If no claim stands 30 days after drand's round, or drand never publishes it, the round ends and the pot stays.

Everybody can compute the right claim: after drand's key all ballots are readable by everyone. One honest watcher is enough, and that is a new assumption: version 2 needed none.

## Be a watcher

```
npm ci && npm run watch -- 0x435057315A46d790e7b6485f93B50b4D7A5Ac888
```

[`scripts/watch.js`](scripts/watch.js) needs nothing from us: it takes a node's word for nothing that the vault can confirm, opens every ballot on your computer and compares. Without a key it only tells you. With `KEY_FILE` it has a wrong ballot opened and earns half the bond. With `COUNT=1` it also brings drand's key, claims the count and settles, so a round ends even if our robot is gone. [Its test](test/watch.test.js) starts it as a separate program against a false count in which one ballot of five is wrong.

Times: joining votePeriod / 3, voting 3 minutes to 7 days, drand's round 1 minute after voting closes, window votePeriod / 3.

## Before you vote

```
npm ci && npm run seats -- 0x435057315A46d790e7b6485f93B50b4D7A5Ac888
```

[`scripts/seats.js`](scripts/seats.js) reads who took the seats, and says how well they would hide you if the largest wallet, or the largest three together, were a spy. At 1,000 seats for the whole supply, 15 seats are 1.5% of it: somebody who wants to know the vote of the only other seat can buy that. It sees wallets, not people, and on testnet our robot paid for the visitors' seats, so there it looks worse than it is.

## Votes never outnumber seats, although seats and tree use the same hash

A commitment is Poseidon(Ax, Ay) and a node is Poseidon(left, right), and Semaphore's circuit accepts a shorter way than 12 steps. So somebody can take two seats with the "commitments" Ax and Ay and vote with the node above them. That is one vote for two paid seats. To get a second vote from the same seats, Ax itself would have to be the hash of another known key: as hard as finding a collision. Beside an empty place, Poseidon(0, 1) is the commitment of the secret 0: one paid seat, one vote.

## Who could cheat, and how

| Who | What they try | What happens |
| --- | --- | --- |
| A voter | votes twice with one seat | The second ballot has the same nullifier and is refused |
| A voter | hides or damages a ballot | Not possible: whatever is accepted opens to one of the four choices, and nobody asks the voter |
| A voter | seals two opposite ballots, to open one later | Both need a paid seat, both open, both count |
| A relayer | changes a ballot, or keeps it for a later round | The proof covers the ballot, the vault and the round. Refused |
| A relayer | does not send a ballot | The voter sees that it is missing, and can send it from any wallet |
| A relayer | notes from whom seat and ballot came | Possible. On [the page](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html) tick "I send the ballot myself". You get a link to your sealed ballot, and another device, a friend or any wallet sends it. Then the robot gets seat and ballot from two places, or never gets the ballot |
| A public node | learns from the page's questions which ballot is yours | The page never asks about one ballot. It takes the whole list and looks in your browser. Until the evening of 2 January 2027 it did ask; we found that ourselves and closed it ([test](test/page.test.js)) |
| Anyone | copies a ballot | It needs a proof of its own, and under another nullifier it says something random |
| Anyone | claims a wrong count | One honest watcher opens one wrong ballot in the contract and takes half the bond |
| Anyone | brings a wrong key | Refused. The contract checks drand's signature |
| The token's creator | wants a part without a vote, or twice, or more than agreed | Not paid without a counted vote. Money is shared once, and the part is fixed and at most half |
| The token's creator, or us | takes the pot | No function does it |

[For OpenFour's reviewers and for creators](OPENFOUR.md): which of OpenFour's contracts it runs on, what to fill in, its checklist, and what a false count could win.

## What is not hidden, and not solved

- Who takes how many seats, and when. Few seats hide little: you are one of the seats, no more. [How little](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/hidden.html), with [the calculation](../demo/crowd.js) and [its test](../test/crowd.test.js).
- The sender and the time of a ballot. Use a relayer or a fresh wallet, and not ten ballots in one minute. Nothing here hides your internet address from the node, the robot or the page's host: for that you need Tor or the like.
- The result, and so the choices themselves, without names. If all ballots say the same, everybody knows what each seat that voted said.
- A voter can still prove a vote to a buyer by giving away the seat's secret or the ballot's. Vote buying is not solved.
- Large holders still have more seats, and with more wallets also more than the limit for one.
- If nobody honest watches during the window, a wrong claim stands. Our robot watches the testnet vault. A real token needs several watchers, and [anybody can be one](#be-a-watcher).
- A token that was made without any share of the tax for its holders refuses money for them. There a vote for "holders" leaves the pot where it is.
- The deposit is a twentieth of the pot, and a liar who controls the community address could win all of it if nobody looks. So the time to check matters as much as the deposit: [what a liar risks](OPENFOUR.md#what-a-liar-risks-and-what-there-is-to-win).
- drand, the security margin of BN254 and the buy-back are as in [version 2](../README.md#who-could-cheat-and-how). The proof adds Semaphore's circuit and its setup ceremony, used unchanged.

## Tests

Needs Foundry and Node.

```
npm ci
npm test
```

| Run | What it shows |
| --- | --- |
| `Proof.t.sol`, 4 tests | Real Semaphore proofs through the real verifier, from the seal to the result. A changed ballot and a proof for another round are refused |
| `SlowFuse.t.sol`, 45 tests | The table above, seats, claims, bonds, ties, failed payments, buy-backs. Token, pool and proof are stand-ins here |
| `Creator.t.sol`, 11 tests | The creator's part: each result, no vote, kept money, a failed payment, a burn that comes back, receivers that burn all their gas. And the limit for each wallet |
| `Seal.t.sol`, 7 tests | The pairing equals noble-curves on 100 inputs, and a real drand key opens real ballots |
| `Invariant.t.sol`, 2 rules | Random calls in any order: every seat is paid for and can be given back, money leaves only by a decided option, and the creator never has more than the agreed part of all that came in |
| `seal.test.js`, `seat.test.js`, `judge.test.js`, `seats.test.js`, `page.test.js`, `scribble.test.js` and `today.test.js`, 22 tests | The browser side, and the page where you [cheat the count](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/lie.html): each of the 96 ways to lie about one of its 32 ballots is found. Ballots made of 40 nonsense texts are all valid, and all open |
| `watch.test.js`, 5 tests | The watcher, as a program of its own on a local chain, with real ballots and Semaphore's verifier |

An AI reviewer found 18 defects in contract, robot and page before this went on testnet. All are fixed. That is not an audit.

## Gas

| Step | Gas |
| --- | --- |
| deploy, once: template, verifier, library | 4.5 M + 4.4 M + 1.9 M |
| take five seats | 2.1 M |
| vote, paid by whoever sends it | 400,000 |
| drand's key and the claim, once a round, for up to 128 ballots ([a test](test/SlowFuse.t.sol) keeps it below 400,000) | 370,000 |
| refute a wrong claim, only if there is one | 4.6 M |

Version 2 needed 3.9 M gas for every ballot that it opened.

## On BNB testnet

The vault in use since 2 January 2027, 09:42 UTC. [`scripts/launch.js`](scripts/launch.js) made it, and 32 of its seats are ours. It differs from the one before in one rule: the deposit for a count has no upper limit.

| | |
| --- | --- |
| Template, [verified source](https://repo.sourcify.dev/97/0x4df2dc026179E5dF01CB3185AAE7033BdEB6a90c) | [`0x4df2…a90c`](https://testnet.bscscan.com/address/0x4df2dc026179E5dF01CB3185AAE7033BdEB6a90c) |
| The token, made by OpenFour's own code | [`0x7d88…2f19`](https://testnet.bscscan.com/token/0x7d88EF672CD26151cB67FE963648bdbd2D902f19) |
| Its vault, a minimal clone of the template, bound by OpenFour's `ForwardVault` | [`0x4350…c888`](https://testnet.bscscan.com/address/0x435057315A46d790e7b6485f93B50b4D7A5Ac888) |
| Its first royalty, sent by `ForwardVault` when the token reached the pool | [0.0002 BNB](https://testnet.bscscan.com/tx/0xf27fc764a40836c6e8332945d2e31df7cb19c5ae40fb83a4d694367788a222d5) |
| Round 1, 2 January 2027: [the start](https://testnet.bscscan.com/tx/0xf7e2e75ce54394845f67adc04aa45493ce0b75fb0bd64b8cc059cb8dd263cf97), one ballot, ours, cast [on the published page](https://testnet.bscscan.com/tx/0x100e98aaab3f8903f311df8678271791cb80e076924d1e10523bcbdd16bdf0bc) as any visitor would, [the count](https://testnet.bscscan.com/tx/0x8fdcf292937e5b3f90491953d2db5a482220c089533435d83bb545baabf4a382) and [the result](https://testnet.bscscan.com/tx/0xed0f5a13d5649dc72ac55b2e65dc7ea56c59de145e27d36662fb7d6a71e409f2) | 09:43 to 09:51 UTC |
| Round 2, **paid by trades only**, as below: six times we [bought](https://testnet.bscscan.com/tx/0x5495f30a00485e42f8e2c44c432d4352fb285bee5e64dd9d542be6ffa045e6dc) and [sold](https://testnet.bscscan.com/tx/0x068c263697822711d0dfc2f45d9efd4a03f3d897ebd0f685102f1857d3be0879), and the tax came [through OpenFour](https://testnet.bscscan.com/tx/0x3855a35027f312078c72c4238d12bd243484db9a2072b96448af1328b41014ca), 0.00218 BNB. [The start](https://testnet.bscscan.com/tx/0x56b86dbda308dc259b92af7e3bafe712daa9a3dcfbb75756cbb5fb050214c7de), 32 sealed ballots from 32 of 33 seats, [the first](https://testnet.bscscan.com/tx/0xb091a253ed2ee7553a477a03944f2a3b433252ca0e6e808af302b1426a5dfa48), [the count](https://testnet.bscscan.com/tx/0xd0767f33e5b95711efc240dc5d1ea9958b2fa8b389c35bc9909cebc34022c50b): **13 keep**, 8 buy and burn, 6 holders, 5 community. [The result](https://testnet.bscscan.com/tx/0x46395cd5327f1389fd47c13a139ea35ab1c6ca389c7c047e2666bacac9171b49): the pot stays | 10:03 to 10:13 UTC |
| Round 3, about the pot that round 2 had kept: [the start](https://testnet.bscscan.com/tx/0x1214e3c05de29a224b502f94a5b3dce9619097eda2df7874280428dccf69785b), 32 sealed ballots, [the first](https://testnet.bscscan.com/tx/0x53b7de25d38bcbf665588ca48795ed51a2cfe29b3aede6dd6777a34a7086708b), [the count](https://testnet.bscscan.com/tx/0x97ca21e09458571211c39c281fc9331b94f25b97b2a16e454fb96ce61eb0734e): 5 keep, 7 buy and burn, **14 holders**, 6 community. [The result](https://testnet.bscscan.com/tx/0x4589a6c9b16ad25b767391a1ed270f3d724c048093ebce2d28f50ba73ad9bb7c): the token takes all 0.00218 BNB and shares it out among its holders | 10:20 to 10:29 UTC |

With "buy and burn" in the first vault and "community" here and in the second one, each of the four results has now happened on the public testnet. All voters and traders were ours.

### The vault before it

With the rule of 16 seats, and a deposit of at most 0.5 BNB. The round with the wrong count ran here. Semaphore's verifier and the library below serve the new vault too.

| | |
| --- | --- |
| Template, [verified source](https://repo.sourcify.dev/97/0xB3f79eDf6E515762933bdEE417d464cae8955444) | [`0xB3f7…5444`](https://testnet.bscscan.com/address/0xB3f79eDf6E515762933bdEE417d464cae8955444) |
| Semaphore's verifier, [verified source](https://repo.sourcify.dev/97/0xA06ad6442A37662aE00dcf983235B94C8760EeaF) | [`0xA06a…EeaF`](https://testnet.bscscan.com/address/0xA06ad6442A37662aE00dcf983235B94C8760EeaF) |
| Library for sealed ballots, [verified source](https://repo.sourcify.dev/97/0x1Fc4C25C2e20330F863f44d007208205db27Cc40) | [`0x1Fc4…Cc40`](https://testnet.bscscan.com/address/0x1Fc4C25C2e20330F863f44d007208205db27Cc40) |
| The token, made by OpenFour's own code | [`0x4582…1b2C`](https://testnet.bscscan.com/token/0x4582EA67F194DDed8F43E51eE3050Def88Eb1b2C) |
| Its vault, a minimal clone of the template, bound by OpenFour's `ForwardVault` | [`0x3b01…4051`](https://testnet.bscscan.com/address/0x3b012029d0fa27A29e4aAAd3581E6DfE0c8D4051) |
| Its first royalty, sent by `ForwardVault` when the token reached the pool | [0.0002 BNB](https://testnet.bscscan.com/tx/0x0ac582e35a6f2f1a1193f3d3eee9dd4cad883030253fb88db4a9dbdc61bee1fe) |
| Round 1, 2 January 2027, 04:23:32 UTC | [starts](https://testnet.bscscan.com/tx/0x5dfaa41db7d173d410314d04318e3874c71eec3ccbdd3bb9d275f73a5c46ed8e) |
| 04:24:35 to 04:25:11, 32 sealed ballots from 32 seats | [the first](https://testnet.bscscan.com/tx/0x6cb2afbf13b8ffead32be200d53576c470906f50f047c786fe282c01d3517261), [the last](https://testnet.bscscan.com/tx/0x399034e9ff31f7cb57845fe19e9a1b7213589bd602593f12d296246d2e15058e), and [all of them](scripts/verify-testnet.js) |
| 04:28:35, **a wrong claim on purpose**: one ballot of 32 given as something else | [410,271 gas](https://testnet.bscscan.com/tx/0x7ae5a2f4de9642f3598a84577b0f637b0eb8259229b99c6e75bd94faf70f2269) |
| 04:28:39, caught by `scripts/watch.js`: the vault opens that ballot itself | [4,637,802 gas](https://testnet.bscscan.com/tx/0xd2852289c2a777ac08c20347e7bab8709ef066f213dabe1b20ae27b7716d8cc8) |
| 04:28:53, the right claim, by the same program | [222,166 gas](https://testnet.bscscan.com/tx/0x3202bcceeb3e51a03856cc30b2209a9d26a6acf7f4da0070b1986d7f3ea849c7) |
| 04:31:57, the result, by the same program | [settled](https://testnet.bscscan.com/tx/0x6ab3e7be875315f701d8a60fc6f3d3fc83579e14ebf665a2c58064e42240576f) |
| Round 3, 2 January 2027, **paid by trades only**: six times we [buy](https://testnet.bscscan.com/tx/0xd5a543c8c8a7183c061a1f31a90f61f07253a467de2f8ddb85f1e1b32fbf279f) and [sell](https://testnet.bscscan.com/tx/0xfe3a192aab5b5deb2cb831616933f744d6a3d065f4cdf9003e26e98fc2bfa20d) the token on PancakeSwap, and its tax goes [through OpenFour to the vault](https://testnet.bscscan.com/tx/0xfbe3b4d00f7d76152b3fdd0c5beb47737f1e88a8af1d56bc616a8d6645ea770f) | 0.00218 BNB in 12 payments, 04:56 to 04:57 UTC |
| [Start](https://testnet.bscscan.com/tx/0xa0364e95606400e18bfb9e4949636c54d22d48495ed5db4ea50d47001bdb83b7), and 32 sealed ballots from 32 of 33 seats: [the first](https://testnet.bscscan.com/tx/0x2e7f1c72ab8969cbe486838fb62889099c61e09b5fbd4fb01731f34c9b6ddef6), [the last](https://testnet.bscscan.com/tx/0x0a22177c8bef647b6d96807ebb95a4b20edf4d4d64c8469daff42630963f250e), and [all of them](scripts/verify-testnet.js) | 04:57:17 to 04:58:45 |
| 05:02:25, the count, by our robot: 4 keep, 9 buy and burn, 6 holders, 13 community | [425,130 gas](https://testnet.bscscan.com/tx/0x3312866d3edf698530f3fd285ef12d89a19945a47785e9639700b0496028d64a) |
| 05:05:27, the result: the community, with the whole pot | [settled](https://testnet.bscscan.com/tx/0x4d51bdfa0e67de1409c8afc6efe291224c0439dd40e42d1786965d7c60ef0213) |

[`scripts/false-claim.js`](scripts/false-claim.js) voted with our seats and lied, from one wallet. It started `scripts/watch.js` as a separate program with a wallet of its own, a public node and the vault's address, and told it nothing else. Our robot did not know this vault yet. So a round ends, and a lie is caught, without our server. Both wallets were ours: that shows that the program works, not that strangers run it. Round 2 was one ballot, ours, cast on the published page as any visitor would.

### The first vault

Made the same morning, without the rule of 16 seats.

| | |
| --- | --- |
| Template, [verified source](https://repo.sourcify.dev/97/0xB7490a2736ec68407c93069B8c255104179e86AD) | [`0xB749…86AD`](https://testnet.bscscan.com/address/0xB7490a2736ec68407c93069B8c255104179e86AD) |
| The token, made by OpenFour's own code | [`0xE81b…f7D0`](https://testnet.bscscan.com/token/0xE81b3cF8D7B06EA15d7B00DeFc44b2329853f7D0) |
| Its vault, a minimal clone of the template, bound by OpenFour's `ForwardVault` | [`0x67D2…2C79`](https://testnet.bscscan.com/address/0x67D241f7BF8Dd8d24a5ca22bA0565323Fc0C2C79) |
| Its first royalty, sent by `ForwardVault` when the token reached the pool | [0.0002 BNB](https://testnet.bscscan.com/tx/0xe513285acbac806db05f0d60e6ca6ac2712d564f52f5b81e92a83bdb83a54254) |
| Round 1, 2 January 2027, 01:00:11 UTC | [starts](https://testnet.bscscan.com/tx/0x406d37507d681ee9c1bc00e4444e05a7e2daec53e15b7ba7155bf170604b1863) |
| 01:01:15 to 01:01:18, three sealed ballots from eight seats | [one](https://testnet.bscscan.com/tx/0xcadd25a54b37ae79c5318d2d21912192e4ab4122e00c6553e4230e0048b273b1), [two](https://testnet.bscscan.com/tx/0x3aff3f0bb999031ad30d3ac9ebb6919e4f722afaafb33ab986f63159bd3c5601), [three](https://testnet.bscscan.com/tx/0x47ce6cc29ed9d55ba1f13c9ab61eb40dbedd1a748bfdcbd9ee472409ce931c6f) |
| 01:05:16, three seconds after drand's key, the count | [370,256 gas](https://testnet.bscscan.com/tx/0x287063da1fc4b56e56c9e25b27fdbbade6083d1ab90ad96794a982512d808906) |
| 01:08:17, after three minutes without an objection, the result: buy and burn | [settled](https://testnet.bscscan.com/tx/0xd7f0224e073851e1ffd2cec326e3f978624ef2b6dfafc0ba7514df7c8fdf5602) |
| [Its first slice is bought back and burned](https://testnet.bscscan.com/tx/0x160ca81c671bbd8fede888b0096d5656d12b37ac37786be39ca4bb2993a99373) | 18,774,629 tokens |
| Round 2, 2 January 2027: [three](https://testnet.bscscan.com/tx/0x655d3379099d805be481eef48339f5670360b8bf5e377b9e10054077be8f3a40) [sealed](https://testnet.bscscan.com/tx/0x838f124c9a0b54333bfb6c36b89284b481c21bf4aa190401a532c083ce064682) [ballots](https://testnet.bscscan.com/tx/0x48ba54c26fd78506c90f058589c7c2600d43f198e855fa9bd632f3db10a27e3a), two for "buy and burn", one for "keep it" | 02:09 UTC |
| 02:13:11, **a wrong claim on purpose**: every ballot said "community", bond 0.05 BNB | [350,461 gas](https://testnet.bscscan.com/tx/0x35d1aa4e776cab7632a5c7092f0e450038edb2e2339a1abd73cb7a7d45518965) |
| 02:13:12, caught: the vault opens one ballot itself, and the claim is void | [4,643,684 gas](https://testnet.bscscan.com/tx/0xa76f1ec8d1f5cdbc6faea2cc9be116190e520e1553da008504f67eca3f55c56d) |
| 02:13:13, the right claim | [180,112 gas](https://testnet.bscscan.com/tx/0x5eae9fffebde8e716a74670d740daa2a9bc5a4f4622a52b9f6efd16c781d010d) |
| 02:16:17, the result: buy and burn | [settled](https://testnet.bscscan.com/tx/0xa19a0ca10c900bf4bf2ae935b24d6a6b5f5650e2a667613a58682ba826a952df) |
| Round 3, 2 January 2027, **paid by trades only**: six times we [buy](https://testnet.bscscan.com/tx/0x73b8553f6b588d8102e020d642b110f000f6f4cafb68384b599ff744a94fa96f) and [sell](https://testnet.bscscan.com/tx/0xba9aab81b7aec8d4dae53be11becf12dec8fcbb0e4ec3e19842adcf412275ec2) the token on PancakeSwap, and its tax goes [through OpenFour to the vault](https://testnet.bscscan.com/tx/0x7ae1ca5cf66a3f8c6e3f45893689a5ae42e08d1356fe792f5174ba72920f63d6) | 0.00218 BNB in 12 payments, 03:02 to 03:03 UTC |
| [Start](https://testnet.bscscan.com/tx/0x50208f8aa214a80f2ab39bc01c1f91e53929ec4dfb81a0ea0899e1ec29d5db57), and three sealed ballots: [one](https://testnet.bscscan.com/tx/0x8a036ffcde5b69c4aaa3b6fce53b1f1fd609c428071d4f03f72c77ffd889b60d), [two](https://testnet.bscscan.com/tx/0x7b7e8d793c30174a031ba2018694f9626e28e8fe71ad259b7f9e8ec577dc81f4), [three](https://testnet.bscscan.com/tx/0xab9ea807a540a19f56e24020690d1020592d6fe71b55be03f082387e73512ffa) | 03:03:53 to 03:05:00 |
| 03:08:58, the count, by the robot | [375,316 gas](https://testnet.bscscan.com/tx/0x9e8c2bace93e7bfab3c3a96f5a5232437719419b392a3418c5edda3939d6be62) |
| 03:11:59, the result: buy and burn, with the whole pot | [settled](https://testnet.bscscan.com/tx/0x3561f5afd6516d42b232e8fdbadb6bf07381c07c05c625cb35f62aa41a85dc73) |

`npm run verify:testnet` checks all of this from public nodes, drand and Sourcify. It opens every ballot itself and compares the count. It sends nothing and needs no key.

Here, in rounds 1 and 2, nearly all of the money was our own top-up, 0.002 BNB each time, and half of the lost bond. Round 3 had no top-up, and neither had round 3 of the second vault: every payment into the pot came from OpenFour's `ForwardVault`, because of trades. The trades, the voters and the robot were ours ([`scripts/trade-round.js`](scripts/trade-round.js)).

In round 2 we lied with [`scripts/false-claim.js`](scripts/false-claim.js), from a wallet of its own, and our published robot did the rest. The script only opened its status page, as any visitor does, and did not tell it about the lie. The liar lost the whole bond.

Round 1 was ours too: three browsers on the published page, to see that it works. Rounds of the vault in use are on [the page](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html).

MIT. `src/semaphore/` and `lib/semaphore/` are unchanged files of [Semaphore](https://github.com/semaphore-protocol/semaphore) 4 and [poseidon-solidity](https://github.com/chancehudson/poseidon-solidity), also MIT.

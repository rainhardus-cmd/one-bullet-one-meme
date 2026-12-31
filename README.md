# Slow Fuse

**A meme token's holders vote in secret on its royalty. When the fuse burns down anyone can open every ballot, so nobody can hide theirs.**

**[Try to hide your vote](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/)**: one minute, no wallet, a real public timer. [Cast a real ballot](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html) on BNB testnet and come back 15 minutes later to see it opened. Or [check a real round](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/real.html) that ran on BNB testnet.

Entry *One Bullet. One Meme.* for the BNB Privacy Hackathon, Four.meme track "Private Moves, Public Memes". Built by one person with AI coding tools. BNB testnet only, not audited.

## The problem

A four.meme token earns a royalty on its trades. What to do with that money (keep it, buy back and burn, pay holders, fund the community) is argued in the open. Whoever sees the count can trade ahead of it, copy it, or wait and vote last.

How much money is that? We read every royalty coin of four.meme that reached PancakeSwap V2 and trades against BNB. By 31 December 2026, 827 of them had paid **21,637 BNB** to founder addresses, and 706 of those 827 pay an ordinary wallet, where one key decides. [Look up a coin](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/coins.html), or see [how it was counted](openfour/README.md#who-gets-the-royalty-today).

Sealed votes fix half of that. In the usual design each voter comes back to open their own ballot. A voter who sees they are losing just does not come back. With tokens in two wallets, they seal two opposite ballots and open only the one that suits them.

## What Slow Fuse does

1. **Seal.** Your browser locks your choice to a future moment of [drand](https://drand.love), a public clock run by many organisations. On chain there is only a sealed ballot and its weight.
2. **Wait.** Nobody can read a choice before that moment: not us, not the token's creator, not the validators.
3. **Open.** drand publishes one key. With it, anyone can open any ballot, and the contract itself reads the choice. The voter is not asked.
4. **Settle.** The result stands as soon as the ballots still closed could not change it. The money goes where the vote says.

It plugs into four.meme's OpenFour as a tax vault template ("Unverified Royalty"): a new token names it, and its royalty flows in. No owner, no upgrade, and no way to the pot except the vote. The template on testnet has [verified source](https://repo.sourcify.dev/97/0x292974193528c13462B964f4d63cD9F0F6341D49), and every vault is a small clone that runs that code.

## Why nobody can hide a ballot

The common time-lock format (drand's tlock) carries a part that a contract cannot check, so a voter can break it on purpose and later decide whether to repair it. Our [first version](https://github.com/rainhardus-cmd/one-bullet-one-meme/tree/882547c/openfour#what-a-cheater-can-still-do) had that hole too.

Here a ballot is only a point on a curve and a number from 0 to 3. Every such pair opens to exactly one choice, so **a ballot that cannot be opened does not exist**. To read it the contract needs the full result of a BN254 pairing, and the chain's precompile only answers yes or no. So the contract computes the pairing itself, for about 3.9 million gas a ballot. Each ballot carries a small fee that pays whoever opens it (it covers the gas up to 0.1 gwei).

[How it works in detail, its threat model and its limits](openfour/README.md)

## What you can check

| Claim | Check |
| --- | --- |
| The sealing is real | [The one-minute page](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/) seals five ballots to a drand round about 20 seconds ahead and opens them with drand's live key |
| The contract reads what was sealed | 50 contract tests, 6 for the browser side and 4 rules over random calls, [in `openfour/test/`](openfour/README.md#tests). The pairing agrees with noble-curves on 100 inputs, and a real drand key opens real ballots |
| The tests would notice a mistake | `scripts/mutate.py` breaks the contracts in 160 small ways, one at a time. The tests catch 153; the other 7 cannot change a result and are listed in the script with the reason |
| It works with OpenFour | `scripts/round.js` puts up an OpenFour set with OpenFour's own kit, launches a tax token with this vault, sells it out to the pool, runs a vote of eight wallets (one person bets on both sides from two of them, another copies a ballot), then buys back and burns. It passes on a local copy of BNB testnet and on BNB testnet itself |
| Many small ballots cannot block it | [250 ballots](openfour/README.md#250-ballots) in one round: a one-ballot lead gets all of them opened and paid for, and an attacker's 240 dust ballots need no opening at all |
| Strangers can take part | [Vote live](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html): the browser makes a wallet and seals the ballot, a small robot lends test tokens and opens every ballot when drand's key is out. The page reads the timer from the chain, so the robot cannot read a ballot early |
| It runs on a public network | [Check the real round](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/real.html): on 30 December 2026 it ran on BNB testnet. Your browser gets the key from drand, opens the eight ballots again and compares the count with the chain. The eight wallets were ours, following a script. [Contracts and transactions](openfour/README.md#the-public-round) |

## What stays public, and what you trust

- **Public from the start:** that an address voted, and with how many tokens. **Public after opening:** what it chose. This vote hides choices while they matter; it does not hide voters.
- **You trust** that a threshold of drand's members do not make a key early together, and that the page you use is the published one.
- **Not solved:** buying votes, and large holders. A voter can prove their choice to a buyer.

## Also here

| | |
| --- | --- |
| [The duel](https://rainhardus-cmd.github.io/one-bullet-one-meme/) | A two-minute western duel between two meme coins, played with sealed picks. The playful way in: [about it](DUEL.md) |
| [`engine/`](engine/README.md) | The draw engine behind the duel: sealed picks plus one Chainlink VRF number. [Live on BNB testnet](engine/testnet/README.md) with verified source, and a real match that [anyone can check](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) in the browser |
| [Slow Fuse video (1:44)](https://youtu.be/GVt6LgZfCF4) | The vote: why, how, and the round that ran on testnet |
| [Duel video (2:26)](https://youtu.be/mxaGcNQ3dEw) | The duel and the engine. Made before the current Slow Fuse |

Earlier work: the DUDEBOMB character and its vault, which draws at random every day on testnet. That vault's code is not part of this entry. New here: Slow Fuse, the draw engine, the verifier and the duel.

We are not affiliated with four.meme, and OpenFour has not reviewed the template.

MIT. Free for anyone.

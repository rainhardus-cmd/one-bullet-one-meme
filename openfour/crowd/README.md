# Six voters on BNB testnet, two of them cheating

A Slow Fuse (`SealedRoyalty`) round with six wallets. The person who runs it confirms **one** transaction; six temporary
wallets, made in the browser, do the rest. Page: https://rainhardus-cmd.github.io/one-bullet-one-meme/crowd/

**What is real and what is not.** Votes, seals, opening and the count are real transactions on a public test chain, with
drand's live signature. All six wallets belong to one person and follow the script below: this tests the machine, it
does not show that a crowd used it. The token is a stand-in with no value, and OpenFour is not part of this run. The
vault is a clone of the template that is already on the chain, whose code is compared with `../src`.

| Voter | Tokens | What it does | What should happen |
| --- | --- | --- | --- |
| 1 | 180 | votes "community" | opened, counted |
| 2 | 210 | votes "keep", the largest single holder | opened, counted, outvoted |
| 3 | 160 | votes "community" | opened, counted |
| 4 | 120 | votes "buy and burn" | opened, counted |
| Spoiler | 30 | flips one bit in the part of its envelope that the contract cannot check when it is sent | the contract refuses the published opening, the vote does not count, its tokens stay locked for 30 days |
| Copycat | 20 | sends voter 1's envelope as its own | the contract sees that it was sealed for another voter: not counted, locked for 30 days |

Expected result: community, 340 of 670 opened tokens. The spoiler is the known weakness from
[the module's README](../README.md#what-a-cheater-can-still-do): somebody who breaks an envelope can still open it
alone, late, if they kept the right value. Here nobody does.

## Times and cost

Voting 10 minutes (the page needs one or two), opening from minute 25 for 3 hours, payment after that. The page must stay
open for about the first half hour; later steps wait for the next visit. It needs about 0.02 tBNB. The pot (0.01) and the
leftover gas money go back to the wallet that started it; the round costs about 0.005, less than half of it for the
random number, which a round without a tie does not use.

The keys of the six wallets stay in the browser's storage. If that is lost, `finish.js` opens the honest votes and
settles from any wallet.

## Check it

```
npm run build:crowd                      # one folder up
node crowd/check.js <setup transaction>  # read only: 14 checks, from chain data and drand
```

## Test

`npm run test:crowd` runs the page in Chromium with a fake wallet on a local fork of BNB testnet that starts 45 minutes in
the past. It covers a refused, a replaced and a cancelled transaction, a second visitor, a reload, both cheaters, the
payment and the checker. Needs Foundry and Playwright. Nothing is sent to a real network.

# Trial page: one sealed vote on BNB testnet

One person with one browser wallet and about 0.03 tBNB runs a whole Slow Fuse (`SealedRoyalty`) round on a public
test chain, and opens the envelope with drand's live signature.

**What is real and what is not.** The token is a stand-in made for this trial (`src/TrialSetup.sol`),
with no value. **OpenFour is not part of this public run**: no TaxToken and no ForwardVault. That part
ran on a local copy of the chain (`../scripts/fork-run.js`). The vault is the SealedRoyalty code in
`../src`, unchanged, and the draw engine is the one already on BNB testnet. The only option the page
votes for is "community", which pays without a pool.

## Steps and cost

| Step | Wallet asks | Gas (local fork) |
| --- | --- | --- |
| Set up: SealedRoyalty, stand-in token, vault, 0.01 tBNB pot | 1 transaction | 3.71 M |
| Start the round (also pays about 0.002 tBNB for a random number) | 1 transaction | 334,000 |
| Approve the stand-in tokens | 1 transaction | 46,000 |
| Vote | 1 message signature, 1 transaction | 261,000 |
| Open | 1 transaction, anyone | 96,000 |
| Settle | 1 transaction, anyone | 59,000 |
| Unlock | 1 transaction | 71,000 |

With one wallet that is **7 transactions and 1 message signature**, plus the wallet's own prompts to
connect and to switch network. Gas is about 4.6 million in all: about 0.0046 tBNB at 1 gwei, about
0.0005 at 0.1 gwei. On top, 0.01 goes into the pot (to you, or to the second address you enter) and
about 0.002 pays for the random number.

One voter cannot tie, so no random number is drawn. What is left of that payment stays with the
engine until someone calls its `refund`, and then goes to the vault, not to the wallet.

## Times

Voting is open 10 minutes from the start. Opening is possible from 25 minutes after the start, for one
hour. Settling is possible from 85 minutes after the start. The page shows these in local time and can
be closed in between: its link (`#setup=<transaction>`) brings the trial back in any browser and
wallet, and everything done is read from the chain.

A vote that is not cast in time: settle later (the pot is kept) or start over. A vote that is not
opened in time does not count, and its tokens stay locked for 30 days.

Opening and settling do not need this page: `finish.js` does both from a command line.

## Check it

Read only, no wallet:

```
forge build                      # one folder up
node trial/check.js <setup transaction hash or record.json>
```

It compares the deployed vault code with `src/`, checks the settings, the engine match, drand's
signature, opens the envelope off chain with tlock, and looks at the community balance before and
after the payment.

## Build and test

```
forge build && (cd trial && forge build) && node trial/build.js    # writes trial/dist/
node --test trial/test/page.test.js
node --test trial/test/recovery.test.js
node --test trial/test/missed.test.js
```

The page is `trial/dist/trial.html` and `trial.js`; serve the two files over HTTPS (a wallet does not
work on a page opened from a file). The tests need Chromium through Playwright. They run the page with
a fake wallet on a local fork of the chain that starts 45 minutes in the past, so that drand's
signature for the round already exists. Nothing is sent to a real network.

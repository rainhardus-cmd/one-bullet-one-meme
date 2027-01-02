# Slow Fuse for OpenFour: for reviewers and creators

Slow Fuse is a tax vault template for the path that OpenFour calls [Unverified Royalty](https://github.com/four-meme-community/openfour-docs/blob/079a45e/docs/mechanisms/unverified-royalty.md). "Unverified" is OpenFour's word for every template from outside. OpenFour has not reviewed or endorsed this one. It is not audited, and it is not deployed on mainnet.

## It works inside the OpenFour that runs on BNB Chain today

The quickest look is [in your browser](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/today.html), about 20 seconds, no wallet. Or, for all four results in half a minute and without Foundry:

```
npm ci && npm run verify:today
```

A public BNB Chain node plays the whole life of a token with `eth_simulateV1`, on the chain's own state of some minutes ago, and throws it away. [`lib/today.js`](lib/today.js) shows what is ours in it: play money, this template's code, and the key that signs new tokens. It needs no permission from anybody, and it does not show what our validator refuses. For that, and for a longer look:

```
npm run verify:mainnet-fork
```

This makes a local copy of BNB Chain as it was some minutes ago, and lets a whole life of a token happen there, in about a minute and a half. It needs Foundry, no key and no account, and sends nothing to a public network. Everything from OpenFour and PancakeSwap is the deployed contract, found from the [Registry address in OpenFour's documentation](https://github.com/four-meme-community/openfour-docs/blob/079a45e/docs/integration-guide.md).

| Step | On the copy |
| --- | --- |
| Create | OpenFour's preset "Royalty" makes the token. Its `ForwardVault` clones our template, binds it and checks it |
| Refuse | With [our validator](#a-validator-for-a-preset-of-its-own) in a preset of its own, Core refuses five bad settings that it lets through today |
| Raise | 18 BNB, as on four.meme, and OpenFour moves the token to PancakeSwap |
| Royalty | Trades with a 3% tax send 1.77 BNB through `ForwardVault` into the vault |
| Vote | 16 sealed ballots with real Semaphore proofs, opened with drand's real key |
| Each result | Keep: the pot stays. Buy and burn: a first slice buys on PancakeSwap. Holders: the token shares the pot out. Community: it arrives |
| A false count | One wrong ballot of 16: caught for 4.6 M gas, and the liar loses the deposit |

**What is changed in the copy.** On mainnet a new token needs a signature from four.meme's server. We have no such signature, so in the copy our test key takes the place of that server. And to try the validator we register a preset in the copy, as the owner of the Registry would. Nothing else of OpenFour is touched.

## What the live vote on testnet runs on

OpenFour recommends its `developer/fork-deploy` kit for tests: it gives you your own set of proxies in front of OpenFour's own code. Our set is made that way. The command above checks it again each time.

| | OpenFour's own on testnet | Ours | The code behind both |
| --- | --- | --- | --- |
| Registry | [`0xE501…7060`](https://testnet.bscscan.com/address/0xE5014c0616e528B0ABF7CC120A58032c1FbE7060) | [`0xf979…7A5a`](https://testnet.bscscan.com/address/0xf97904d6039E8a42b20Aac7C9d7631E671717A5a) | [`0x4539…4071`](https://testnet.bscscan.com/address/0x4539839A0DC318E6dcFb43AaaEEfc391C85f4071) |
| Core | [`0xd6DA…85Db`](https://testnet.bscscan.com/address/0xd6DAC7815A3B007822E0829bcDB3f193041285Db) | [`0x833d…1423`](https://testnet.bscscan.com/address/0x833d00f88e880eb4fef528034e3609C6Ff7b1423) | [`0xEDF7…1033`](https://testnet.bscscan.com/address/0xEDF713d363b481cFB1824De1312c88D0bA541033) |
| FeeRouter | [`0x5BEA…cc87`](https://testnet.bscscan.com/address/0x5BEA99298A6E731897ef2516EafC1f0289e0cc87) | [`0x8dC7…815F`](https://testnet.bscscan.com/address/0x8dC7695E33cAEceFA409493A0Ed05c302FAf815F) | [`0xdFD0…9459`](https://testnet.bscscan.com/address/0xdFD0946F09c1d262A123345B82a2439797AB9459) |
| `ForwardVault` | [`0xf217…4091`](https://testnet.bscscan.com/address/0xf2171bAbC2142F192eFF889D577642ad55b44091) | the same | byte for byte [the one in use on mainnet](https://bscscan.com/address/0x98cAD6E6f70cf11c247d07A649D4ba54653aeA15) |

OpenFour's documentation names `0xD391…47e4` as the mainnet `ForwardVault`. On 2 January 2027 the "Royalty" preset used `0x98cA…eA15` instead.

## For a creator

On four.meme's page: a token with a royalty, "Unverified Royalty", and the address of the template. The page then reads these fields from the template itself. None of them can be changed later.

| Field | What it means | For a real coin |
| --- | --- | --- |
| Community address | Receives the pot when "community" wins | A Safe with several signers. A single wallet would bring back the problem that the vote solves |
| Voting (seconds) | 180 to 604,800 | 86,400 (a day) or more. Taking seats before the vote and checking the count after it last a third of this each. On testnet a vote lasts three minutes, so that visitors can see the end |
| Seats | The supply is worth so many, 100 to 4,000 | 1,000 |
| Seats per wallet, at most | One address holds no more at a time | 10, which is 1%. Somebody with many wallets can take more, but has to pay for each seat all the same |
| Creator's wallet, creator's part | 0 to 5,000, in hundredths of a percent, so at most half. Paid only after a vote that counted | Your choice, for everybody to read. For example 2,500: a quarter |

- **Give the holders a share of the tax, however small.** An OpenFour token that was made without one refuses money for its holders for ever. A vote for "holders" would then leave the pot where it is. We found this with the test above.
- The quote must be WBNB.
- The author of the template takes nothing, so `ForwardVault` passes on everything and not 94%.

### What a creator gives up, and what for

- **You keep the part that you fix at the launch, at most half, and get it only when your holders vote.** The rest is theirs to decide about. You cannot change that later, and neither can we. You can still hold tokens and take seats like everybody else.
- **Not the whole tax has to be voted on.** The parts for holders, burning and liquidity are fixed when the token is made and never pass through the vault. Only the founder's part does.
- **In return nobody has to trust you with it.** Of the 827 coins [we counted](../README.md#who-gets-the-royalty-today), 706 pay one ordinary wallet, and buyers can only hope. Here they can read in the contract how much is yours, and that you cannot touch the rest.

Whether that is worth a royalty to enough creators, we do not know. We have not asked them yet.

### How long a false count can be caught

| Voting time | Time to check the count |
| --- | --- |
| 3 minutes (testnet) | 3 minutes |
| 1 day | 8 hours |
| 7 days | 2 days 8 hours |

### What a liar risks, and what there is to win

| Pot | Deposit | For whoever catches it |
| --- | --- | --- |
| 0.002 BNB (testnet) | 0.05 BNB | 0.025 BNB |
| 1 BNB | 0.05 BNB | 0.025 BNB |
| 5 BNB | 0.25 BNB | 0.125 BNB |
| 10 BNB | 0.5 BNB | 0.25 BNB |
| 100 BNB | 5 BNB | 2.5 BNB |

A false count cannot send the pot to the liar. It can only choose another of the four results. That is worth something to whoever controls the community address, and to large holders. **The deposit is 5% of the pot, without a limit, but still only 5%.** What makes lying hopeless is that one honest look is enough to lose it, and that there are hours to look. Several watchers should run for a coin with a large pot: [anybody can be one](README.md#be-a-watcher). Whoever counts honestly has to put down the same deposit until the result, and gets all of it back. If nobody can, the round ends after 30 days and the pot stays. So do not let a pot get very large: a round can start as soon as the last one has ended.

## A validator for a preset of its own

OpenFour's Core can ask a validator before it makes a token. "Royalty", the preset of today, knows nothing about votes, so it accepts settings with which a vote could not keep its promise. Nobody can repair them later. [`SlowFuseValidator.sol`](src/SlowFuseValidator.sol) keeps every rule of that preset and adds these:

| Refused | Because |
| --- | --- |
| No share of the tax for holders | The token would refuse money for its holders for ever, so a vote for them would do nothing |
| A community address that is an ordinary wallet, or a Safe that one signature opens | One key would decide again |
| A vote shorter than a day | Nobody has time to check the count |
| A wallet that may take more than 2% of the seats | One holder alone could be most of the crowd |
| More than half for the creator, or a creator who is also the community | The holders would decide about too little |
| No tax, or no founder share | There is nothing to vote on |
| Another template, another kind of vault, or a quote that is not WBNB | It would not be this vote |

It cannot see that several keys are in one hand, or who stands behind a contract that is not a Safe.

**OpenFour would have to register such a preset. It has not, and we have not asked yet.** Until then a creator can still choose badly on four.meme's page. The rules are tested in [`SlowFuseValidator.t.sol`](test/SlowFuseValidator.t.sol), and the command at the top tries them with the Core that runs on BNB Chain.

## OpenFour's checklist for a template

From the [developer guide, 25.5](https://github.com/four-meme-community/openfour-docs/blob/079a45e/docs/developer-guide.md).

| Asked | Answer |
| --- | --- |
| The deployed code is the intended one | Testnet: [verified source](https://repo.sourcify.dev/97/0x4df2dc026179E5dF01CB3185AAE7033BdEB6a90c) of the version before the creator's part and the limit for each wallet. Mainnet: not deployed |
| `initialize()` cannot be called twice | `taxVaultToken` must still be zero, and in the template itself it is set in the constructor: `test_setUpOnlyOnce` in [`SlowFuse.t.sol`](test/SlowFuse.t.sol) |
| Token and quote match after set-up | `ForwardVault` checks it, and so does the test above |
| `authorWallet()` | Always zero |
| Native and ERC20 receipts | Only WBNB as the quote, so the tax arrives as BNB. Any other quote is refused when the token is made |
| Fee on transfer | `join` compares balances and refuses seats for which fewer tokens arrive: `test_aTokenThatTakesAFeeIsRefused` |
| Failed sends, re-entry, zero amounts | A receiver that refuses leaves the pot for the next round. All functions that move money are guarded. Both are tested |
| Who can withdraw | Nobody. There is no owner. The pot leaves only by a settled vote, and so does the creator's part |
| The fields encode what the contract reads | The test above encodes them from the template's own description, as the page does |
| Source, settings, tests, audit | [`src/`](src), [`foundry.toml`](foundry.toml), [`test/`](test). No audit |

# Threat model

The engine hides **each choice until a set time**, and fixes the list of choices before the random number exists. It does not hide who took part, and it does not keep choices hidden afterwards.

**Words used here.** drand is a public service run by independent organisations. Its "quicknet" network publishes a new signature every 3 seconds, numbered in rounds. Something encrypted to round R can be opened once R's signature is out. "The drand threshold" means enough of those organisations acting together. A round of the engine is "void" when it gets no number in time: it then has no result, for good. A "keeper" is any account that sends `draw`.

## What is private and what is checked

| What | Hidden from | Until | How to check | What remains |
| --- | --- | --- | --- | --- |
| A choice (option) | Everyone, operator and contract included | drand round R, at least 60 s after envelopes close | `bin/verify.js` opens every envelope with R's signature | The drand threshold could open early. A voter can tell others |
| Your side, your envelope key, turnout per side | Nobody | Public at once | `Sealed` events | Turnout is visible before close |
| After R: every choice, next to its key | Nobody | Public for good | Same command | Use a fresh key per match if choices should not be linked |
| The random number | Everyone, before envelopes close | It is requested only after close | `requestedAt` against `closeAt` and R | Chainlink knows it first |
| The result | Everyone, before close | Computable after R and the VRF answer | Verifier, plus the rules contract itself | A late or missing answer voids the round |
| The list of envelopes | Not hidden | Fixed at close | Running hash and counts in storage | Says nothing about who was kept out |

## Attacks and the rule that answers them

| Attack | Answer | What remains |
| --- | --- | --- |
| Read a rival's choice before sealing yours | Time-lock encryption | Spies, drand trust |
| Refuse to reveal a losing choice | There is no reveal step | None |
| Copy a rival's sealed choice and sign it as your own | The sealed text is bound to voter, side, round, match, contract and chain. A copy opens as spoiled and counts for nothing | None |
| Change somebody's envelope on the way | The voter's key signs it, and any changed byte also fails to decrypt | None |
| Replay in another round | Signature and sealed text name the round | None |
| Spoiled or garbage envelopes to water down a team | Spoiled envelopes are left out of the tally and of the team size | They still show in the turnout count |
| Ask for a second random number | One request per round. A stuck round is void and stays void | None |
| See the choices, then decide whether to draw | `draw` is only accepted before R | If nobody draws in time the round is void |
| Operator withholds the VRF fee | The match is funded in advance and anyone may call `draw` | A keeper (any account) must still send it |
| Race a void call against a late VRF answer | A fixed limit of 24 hours after the request decides, not the order of transactions | Chainlink could hold its answer past 24 hours |
| Spam envelopes in an open match | No cap on a round, so nobody is crowded out; no contract loop over envelopes | Spam shifts the tally (that is the one-person problem) and costs each checker about 20 ms per envelope. The spammer pays at least about 38,000 gas each |
| Send one bad envelope to make a whole batch fail | Bad or duplicate entries are skipped with an event | None |
| Operator publishes a false result | Verifier compares it with the chain and drand | Somebody has to run the verifier |

## Not solved

1. **One person, one vote.** A voter list (Merkle root of key and side, fixed when the match opens) limits keys, not people. Whoever builds the list can add keys. Without a list anyone can seal any number of times with new keys.
2. **Censorship and stuffing by the operator.** The relayer can delay or drop envelopes, or add its own if the match is open or it controls listed keys. A voter can get a dropped envelope sent by any other account before close, but must notice in time. Seal early and check `hasSealed`.
3. **A spy inside a team.** A member can pass on what the team agreed to choose.
4. **Wallet privacy.** Whoever sends a transaction is public. A voter who sends their own envelope links that wallet to it. A voter list made of wallet addresses links choices to wallets after R; list fresh keys instead.
5. **Network metadata.** The relayer and RPC servers see IP addresses and timing.
6. **drand League of Entropy.** A threshold of its members working together could open envelopes early. If quicknet stopped, envelopes would stay closed and the round could not be computed.
7. **Chainlink.** The number is trusted as Chainlink VRF v2.5 delivers it. Chainlink can change the wrapper's price or switch it off; that leads to void rounds.
8. **The RPC server you check against.** It can lie about the chain. Use one you trust, or two.
9. **The contract code.** The verifier checks that the event logs match the totals stored in the contract and, on BNB testnet, that the engine uses Chainlink's VRF contract. It does not check the engine's code: compare the verified source on the explorer once.
10. **The rules contract.** Whoever opens a match picks it. A rules contract that reads changeable data could change a result later, so read its source and pass `--rules` to pin it.
11. **A voter's own device and the web page that seals.** A bad page can encrypt something else or leak the choice.
12. **Changing your mind.** One envelope per key and round counts: the first on chain. A voter who signs two cannot control which the relayer sends.
13. **Relayer cost.** A relayer should check signatures and the voter list before it pays gas for an envelope.

## Who can still do what

The contracts have no owner, admin, pause or upgrade.

| Who | Can |
| --- | --- |
| Whoever opens a match | Before the first envelope: pick rules contract, voter list and all times. Afterwards: receive the unused VRF budget |
| Relayer | Choose which envelopes to send, and when |
| Anyone | Send signed envelopes, call `draw`, add VRF budget, void a round that the time rules say is dead, trigger the refund |
| Chainlink | Produce the number, or not answer |
| BNB validators | Order, delay or censor transactions; set block times within protocol limits |
| drand members (threshold) | Publish R's signature; together, open early |

## Timing

Envelopes are accepted while `block.timestamp < closeAt`. R is published at `1692803367 + (R - 1) * 3`, and the contract requires that to be at least 60 s after `closeAt`. That is 20 drand periods, far more than the few seconds a BNB block time can be off. The gap between `closeAt` and R is also the only time in which `draw` is accepted. If a person sends `draw` by hand, set R a few minutes after `closeAt`.

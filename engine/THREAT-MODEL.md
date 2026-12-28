# Threat model

The engine hides **each choice until a set time**, and fixes the list of choices before the random number exists. It does not hide who took part, and it does not keep choices hidden afterwards.

**Words used here.** drand is a public service run by independent organisations. Its "quicknet" network publishes a new signature every 3 seconds, numbered in rounds. Something encrypted to round R can be opened once R's signature is out. "The drand threshold" means enough of those organisations acting together. A round of the engine is "void" when it gets no number in time: it then has no result, for good (somebody still has to send `voidRound` to record it). A "keeper" is any account that sends `draw`. The "seed" is what the rules use: the VRF number, the envelope list and drand's signature for R, hashed together.

## What is private and what is checked

| What | Hidden from | Until | How to check | What remains |
| --- | --- | --- | --- | --- |
| A choice (option) | Everyone, operator and contract included | drand round R, at least 240 s after envelopes close | `bin/verify.js` opens every envelope with R's signature | The drand threshold could open early. A voter can tell others |
| Your side, your envelope key, turnout per side | Nobody | Public at once | `Sealed` events | Turnout is visible before close |
| After R: every valid choice, next to its key (bad envelopes open as spoiled) | Nobody | Public for good | Same command | Use a fresh key per match if choices should not be linked |
| The VRF number | Everyone, before envelopes close | It is requested only after close | `requestedAt` and `answeredAt` against `closeAt` and R | Chainlink knows it first, but it is only part of the seed |
| The seed and the result | Everyone, unless Chainlink and the drand threshold act together | drand round R | Verifier, plus the rules contract itself | A late or missing answer voids the round |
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
| Ask for a second random number | One request per round. A dead round is void and stays void | None |
| See the choices, then decide whether to draw | `draw` is accepted only until 120 s before R | A block clock running more than 60 s behind real time would break this. If nobody draws in time the round is void |
| Operator withholds the VRF fee | The match is funded in advance for one draw per round at its gas cap, and anyone may call `draw` | A keeper must still send it. Blocks above the cap, or a large Chainlink price rise, void rounds unless someone adds money (price) or gas falls |
| Chainlink waits to see the result, then answers or not | The answer is accepted only until 60 s before R. Before that the seed depends on a drand signature that does not exist yet | Chainlink can still refuse or be late, without knowing the outcome: the round is void |
| Race a void call against a late VRF answer | A block time decides, not the order of transactions | None |
| Spam envelopes in an open match | No cap on a round, so nobody is crowded out; no contract loop over envelopes | Spam shifts the tally (that is the one-person problem) and costs each checker about 20 ms per envelope. The spammer pays at least about 38,000 gas each |
| Send one bad envelope to make a whole batch fail | Bad or duplicate entries are skipped with an event | None |
| Operator publishes a false result | The verifier requires the published result to equal what it computes, field for field | Somebody has to run it, on an RPC server they can trust |

## Not solved

1. **One person, one vote.** A voter list (Merkle root of key and side, fixed when the match opens) limits keys, not people. Whoever builds the list can add keys. Without a list anyone can seal any number of times with new keys.
2. **Censorship and stuffing by the operator.** The relayer can delay or drop envelopes, or add its own if the match is open or it controls listed keys. A voter can get a dropped envelope sent by any other account before close, but must notice in time. Seal early and check `hasSealed`.
3. **A spy inside a team.** A member can pass on what the team agreed to choose.
4. **Wallet privacy.** Whoever sends a transaction is public. A voter who sends their own envelope links that wallet to it. A voter list made of wallet addresses links choices to wallets after R; list fresh keys instead.
5. **Network metadata.** The relayer and RPC servers see IP addresses and timing.
6. **drand League of Entropy.** A threshold of its members working together could open envelopes early. If quicknet stopped, envelopes would stay closed and the round could not be computed.
7. **Chainlink.** The number is trusted as Chainlink VRF v2.5 delivers it. Chainlink can change the wrapper's price or switch it off; that leads to void rounds. **Chainlink and a drand threshold acting together** would know the outcome before answering and could withhold the answer, voiding rounds they dislike. They still could not choose the seed.
8. **The RPC server you check against.** It can lie about the chain. Use one you trust, or two.
9. **The contract code.** The verifier checks that the event logs match the totals stored in the contract and, on BNB testnet, that the engine uses Chainlink's VRF contract (elsewhere it answers `OK, BUT`). It does not check the engine's code: compare the verified source on the explorer once.
10. **The rules contract.** Whoever opens a match picks it. A rules contract that reads changeable data could change a result later. The checker answers `OK, BUT` for rules it does not know unless you pin the address with `--rules`; pin it only after reading its source.
11. **A voter's own device and the web page that seals.** A bad page can encrypt something else or leak the choice.
12. **Changing your mind.** One envelope per key and round counts: the first on chain. A voter who signs two cannot control which the relayer sends.
13. **Relayer cost.** A relayer should check signatures and the voter list before it pays gas for an envelope.

## Who can still do what

The contracts have no owner, admin, pause or upgrade.

| Who | Can |
| --- | --- |
| Whoever opens a match | Before the first envelope: pick rules contract, voter list and all times. Afterwards: receive the unused VRF budget |
| Relayer | Choose which envelopes to send, and when |
| Funder of a match | Send the unused budget to another address after every round is final |
| Anyone | Send signed envelopes, call `draw` (at a gas price up to the cap, paid from the budget), add VRF budget (not refundable to them), void a dead round, trigger the refund to the funder |
| Chainlink | Produce the number, or not answer |
| BNB validators | Order, delay or censor transactions; set block times within protocol limits |
| drand members (threshold) | Publish R's signature; together, open early |

## Timing

All limits are block times, measured back from the moment drand publishes round R (`1692803367 + (R - 1) * 3`):

| Limit | When | Why |
| --- | --- | --- |
| Envelopes close (`closeAt`), `draw` opens | at least 240 s before R | |
| Last `draw` | 120 s before R | leaves 60 s or more for the answer |
| Last VRF answer | 60 s before R | 20 drand periods, about 130 BNB blocks, of room for a block clock that runs behind |

Chainlink's answers measured from public logs on 2026-12-28: testnet 33 requests, median 7 s, longest 9 s; mainnet 6 requests, 6 s. The mainnet sample is small. An answer slower than the time left voids the round.

## Why the seed does not add players' salts

Every envelope contains a random salt, and mixing the salts into the seed was considered. It adds nothing: the salts are locked to the same drand signature as the choices, so whoever can read them early already has that signature, and whoever does not have it cannot compute the seed anyway. The seed therefore mixes the VRF number, the envelope list and R's signature.

## Rounds that share a window

All rounds of the window are sealed to the same R and closed at the same second, so none can be opened, changed or added after another is known. Each envelope is signed for one round and tied to it inside: copied to another round it is skipped or opens as spoiled. One VRF number serves the window; the seeds differ by round id and envelope list. Consequences:

- A missed or late draw voids every round of the window at once.
- Nobody can react to round 1 in round 2: all picks are blind. That is a property of the game, not only a safeguard.
- Who sealed which rounds, and on which side, is public while the window is open, as for single rounds.

## How short could the times be

Today: envelopes close at least 240 s before R; `draw` until 120 s before; the VRF answer until 60 s before. Measured on 2026-12-28 from one machine: the newest block's timestamp was 0.1 to 1.5 s behind that machine's clock (median 0.8 s, both BNB chains; timestamps are whole seconds); drand served a round 0.2 to 0.5 s after its time; VRF answers took at most 9 s on testnet (33 requests) and 6 s on mainnet (6). These are short samples from calm hours, not limits.

| `closeAt` to R | Last answer before R | Time for the answer | Time to send `draw` | For |
| --- | --- | --- | --- | --- |
| 240 s (now) | 60 s | 60 s | 120 s | the safe default |
| 90 s | 30 s | 30 s | 30 s | a quick match with a reliable keeper |
| 60 s | 15 s | 20 s | 25 s | the shortest that still makes sense; not advised for money |

What gets weaker when shortened: the room for a block clock that runs behind (a chain that stalls or a validator with a late clock could again let somebody read the choices and then decide whether to draw, or choose whether an answer lands); more void rounds when the keeper, the RPC server or Chainlink hiccups; less time for anybody else to notice a missing `draw` and send it. These times are constants of the engine: shorter ones need a new deployment. Nothing has been shortened.

## What gets stronger with use, and what does not

Stronger with more players:
- **More checks.** A page that runs `checkLastRound` before sealing turns every returning player into a checker of published results. This catches a false result or a swapped record. It does not catch a fault shared by everybody: the same code, the same RPC server, or a dishonest page that only pretends to check.
- **A larger crowd around a throwaway key.** After R each choice is public next to its key. Guessing which person holds which key is harder among many, if they used fresh keys and nothing else (IP address, timing, funding wallet) gives them away.
- **More people who can send a dropped envelope.** Anyone can relay a signed envelope, so one operator is less able to keep somebody out, if the player notices before close.

Not stronger:
- Many keys held by one person. A bigger count is not more people.
- The random number. It rests on Chainlink and drand, however many play.
- The operator's voter list.
- Trust in the engine's code and the RPC server.
- A bigger crowd is also a bigger target: more reason to attack the sealing page, the relayer or the voter list.

# One Bullet. One Meme.

*Only one meme survives.*

**The engine is the entry. The duel is its demo.**

The DUDEBOMB draw engine lets a crowd make a secret choice together and get a result nobody can bend:

1. **Seal.** Every choice is locked before luck exists.
2. **Draw.** One random number, made only after sealing.
3. **Decide.** That number settles everything, step by step: when, what, how big, exactly how much.
4. **Check.** Anyone can redo the whole draw and catch a cheat.

Meme coin communities plan and vote in the open, so a rival can read the plan and act first. In this demo, a rival who sees what the other gang loads wins 73% of matches instead of 50%. That gap is what sealing protects. The same four steps fit fan votes, raffles without entry fees, and drop rates in small games.

**[Watch the video (2:26)](https://youtu.be/mxaGcNQ3dEw)**

The demo is a western revolver duel between two coin symbols, for example DUDEBOMB against BITCOIN. **[Play it here](https://rainhardus-cmd.github.io/one-bullet-one-meme/)** or open `index.html`: one file, no wallet; practice and the recorded duel need no network (only the background music, in `music/`, is fetched from the same site). Built for the BNB Privacy Hackathon, Four.meme track "Private Moves, Public Memes".

| Part | Where | State |
| --- | --- | --- |
| The engine | [`engine/`](engine/README.md) | Contracts, library and verifier work on a local chain with real drand data and a mock VRF. [Live on BNB testnet](engine/testnet/README.md) with verified source: a full match ran with the real Chainlink VRF. Not audited |
| Run it yourself | [`testnet/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/testnet/) | Run one whole match on BNB testnet with your own wallet and free test BNB, about 15 minutes. Built from `engine/web/trial.js` |
| Check the first real match | [`check/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) | One click, no wallet: your browser opens the 36 picks and works the result out again |
| For four.meme tokens | [`openfour/`](openfour/README.md) | **Slow Fuse** (contract `SealedRoyalty`), a tax vault template for OpenFour: holders decide by sealed vote what happens to a token's royalty (keep, buy and burn, pay holders, community). Contract and tests; run on a local copy of BNB testnet with the live engine and OpenFour's own kit. [One round ran on the public testnet](openfour/README.md#trial-on-the-public-testnet) with a stand-in token and one voter. Not audited, not on mainnet. [Its open problem](openfour/README.md#what-a-cheater-can-still-do): a voter can decide late whether their own vote counts |
| Try Slow Fuse, the sealed royalty vote | [`royalty/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/royalty/) | One round on BNB testnet with your own wallet, free test BNB and a stand-in token (OpenFour itself is not part of this one). About 90 minutes, mostly waiting; the page can be closed. Built from [`openfour/trial/`](openfour/trial/README.md) |
| What it hides, and what it does not | [`engine/THREAT-MODEL.md`](engine/THREAT-MODEL.md) | The threat model of the engine: who could cheat, how, and what is left open |
| The demo duel | `index.html` | Three buttons. "Play now" is practice: its random number and fans are simulated in the browser. "Watch a real duel" replays real match 1 from BNB testnet with its recorded seeds and picks. "Join high noon" plays a live match on BNB testnet, without a wallet |

> **To everyone who entered the hackathon.** While we all wait for the results, come and have a duel, just for fun. Whatever the result: well done, all of you. Good luck with the contest, with your project, and with everything that comes after.

## In one line
**You call** a chamber. **Your gang loads** the most-called one. **Luck decides** the rest: which chamber comes up first, fire or dodge, and the power.

## For four.meme communities
A four.meme token has a crowd that decides things in the open: what to do with its royalty, whom to raid, when to act. Whoever reads the chat first can act first. This project gives that crowd a sealed decision that anyone can check afterwards. The users are token communities and the people who launch tokens for them.

- **For the token:** **Slow Fuse** ([`openfour/`](openfour/README.md)) is a tax vault template for OpenFour's "Unverified Royalty" slot. Holders decide by sealed vote what happens to the royalty. It ran with OpenFour's own kit on a local copy of BNB testnet, and one round ran on the public testnet with a stand-in token.
- **For the crowd:** the duel is the same sealed vote as a game between two memes.
- **For builders:** [`engine/`](engine/README.md) is MIT and holds no game rules; fair launches, raffles without entry fees or drop rates can use it.

We are not affiliated with four.meme, and OpenFour has not reviewed the template.

## Who can see what
For a live match (high noon, or your own through `testnet/`). In practice mode everything stays in your browser.

| Information | Before the closing time | After it |
| --- | --- | --- |
| Which chamber you called | Only your browser. On chain it is a time-locked envelope | Everyone: any envelope can be opened with drand's public signature |
| That an address voted, and for which side | Everyone | Everyone |
| Your internet address | The high noon robot, as with any website. It keeps a salted hash for the daily limit | The same |
| The random number | Nobody: it is asked for only after the envelopes are closed | Everyone, with Chainlink's proof checked on chain |

What has to be trusted: that a threshold of drand's members do not open envelopes early together, that Chainlink VRF answers, and that the page you use is the one published here. In a high noon match the first visitor's browser makes the simulated fans' calls, so that browser knows them.

How others verify: the envelopes, the random number and the result are on chain. [`check/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) works the match out again in your own browser.

## Rules: one bullet a round, high noon
- 100 HP each, up to 3 rounds. You are the boss of one gang of outlaws.
- Before the match you call a chamber (one of six) for each of the three rounds. A call is one vote, not the loading itself. Keep your calls secret. You see your gang's favourite chamber for every round, and you can change any call until you seal.
- One seal for the whole match. There is no way back: the three rounds then play straight through. A knockout ends the match and the later bullets stay unused.
- In each round a gang loads its most-called chamber for that round (tie: the lower number). About 2 in 3 fans follow the boss; the rest choose alone. Both sides, all three rounds, are decided before sealing.
- One spin turns both guns the same way. They pull together, chamber by chamber.
- When your bullet comes up: fire (two in three) or dodge (one in three). A shot hits unless the target is dodging on that very pull.
- Being hit does not cost you your turn. A round ends when both bullets have come up, or someone is at 0 HP. At most one shot per side per round.
- One chamber before theirs: a shot that comes exactly one pull before the enemy's bullet does double damage. It is automatic (`quickDraw: 2`; 1 turns it off).
- After 3 rounds higher HP wins. HP 0 ends the duel.

## Mechanism and numbers
- After sealing, one 32-byte random number is made for the match. This demo makes a separate seed for each round from it (`roundSeed`: SHA-256 of the number and the round). The draw engine gives each round its own seed; `resolveMatch` takes those as `seeds` and the rules stay the same. Separate tagged SHA-256 hashes of a round's seed give the spin (1 to 6, shared) and, for each side, fire or dodge, the power tier and the power. Words that would favour low numbers are thrown away, so there is no modulo bias.
- Power tiers, each a whole number with both ends included: Pop 20-30 (45%), Bang 31-45 (30%), Boom 46-65 (20%), Big Boom 66-80 (4%), JACKPOT 90-100 (1%). A higher tier starts one above the tier below; the jackpot starts at 90.
- Damage = power x (50% + 100% x share), share = the percentage of the gang on the chamber (callers / players, no other constant), x2 one pull early, rounded down once. At most 90; only the jackpot may reach 100.
- A real dodge avoids any power, the jackpot included. Because a side only dodges when its own bullet comes up, this happens only when both bullets are on the same pull.
- The demo enemy boss calls evenly and never sees yours. Each round the fans on their own have a random favourite chamber.
- Each player has one sealed envelope holding the chambers for all three rounds (logic version `one-bullet-one-meme:2`).
- Numbers are in `CONFIG` inside `<script id="logic">`.

## Same steps as the DUDEBOMB vault
| The number decides | DUDEBOMB vault | This duel |
| --- | --- | --- |
| When | Which of 12 daily windows, if any | Which pull |
| What | Buy or sell | Fire or dodge |
| How big | One of 5 size tiers | One of 5 power tiers |
| Exactly | A size inside the tier | A number inside the tier |
| Limit | At most one draw order a day | One sealed envelope a match |

The vault is separate, earlier work and its code is not part of this entry. It has no secret calls; sealing is new here. Damage numbers belong to the game.

## Tests
`node tests/checks.cjs` runs 52 logic checks. They cover the spin, outcomes and tier frequencies, hit and dodge rules, quick draw, caps, KO, the per-round seeds, replay and tampering, the waiting scene's time rules, and that recorded matches replay to their on-chain results. Browser runs cover several screen sizes, uploads, long names, a sandboxed frame, keyboard only, reduced motion, and that the other side's later picks change nothing on screen or in the page text during round 1.

## Any symbol
A fighter is a round symbol with shared limbs, gun, hat and effects. Pick a built-in (DUDEBOMB, BITCOIN, SOCK, CACTUS, BURNT TOAST) or use an image and a name of up to 12 letters. The image is cropped to a circle in your browser and never uploaded. The Bitcoin symbol is drawn here in SVG; the design is widely described as public domain. Made by DUDEBOMB, not affiliated with any other coin.

**A token by its address.** "Change symbol" also takes a BNB Chain token address or a four.meme link. The page reads the token's `symbol()` and asks four.meme's own helper contract (`0xF251F83e40a78868FcfA3FA4599Dad6494E46034`, `getTokenInfo`) whether it was launched there. It only reads, from a public BNB Chain server, after you press the button; no wallet. The coin face is drawn from the symbol's letters, because the logo is not on the chain. The fighter is a costume: nothing is bought, and the duel does not touch the token.

**Challenge another coin.** The button makes a link that brings two coins into the ring, for example [`?left=dude&right=0x0e09…ce82`](https://rainhardus-cmd.github.io/one-bullet-one-meme/?left=dude&right=0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82). Only a built-in symbol or a BNB Chain token address travels in it; pictures and typed names stay in the browser. Whoever opens a link with a token address asks the public BNB Chain server for its symbol right away. The coins shown have not agreed to anything and are not affiliated.

## One scene
From loading to the result the street stays on screen: tap your call for each of the three rounds (or drag the cylinder round, or flick it and let it stop; turning never makes a call and never changes a chamber number), "Let's roll!", then the rounds play themselves. Before each round a short scene shows the gang's calls landing on the chambers, the bullet going to the most-called one, and the cylinder spinning with the bullet staying in its own chamber. Then: standoff, pulls, a short beat, the next round. A small town marshal starts each round. "Skip" jumps to the next round, a second one to the result. The winner blows the smoke off the gun; a knocked-out coin gets a tombstone and a ghost; a coin that loses on points kneels with a white flag; after a draw both sigh. A hit is stamped with the share of the gang that called the chamber ("COMMUNITY CALL!!" at 80% or more, "COMMUNITY CALL!" from 60%, "HIT" below). The stamps are display only: the damage rule is the one above. Gun handling and breath sounds are short CC0 recordings inside the page (see [`SOUNDS.md`](SOUNDS.md); `sounds.html` is a listening page to compare cuts); the rest is made in the browser.

## Under the hood
A strip under the scene (a side panel on a wide screen) prints what is happening at that moment: fingerprints as calls are sealed, the random number, then each hash, the value it gives and what it decides, and the check of every envelope. Four labels show the step: SEAL, DRAW, DECIDE, CHECK. Beside it is the code that is running, taken from the page's own functions as text; in a real match the matching Solidity lines of the engine and the duel rules are shown where there is one (copied from the source when the page is built). The other side's chamber is not printed before its bullet comes up.

**Sound.** Three recorded cuts of each mechanical and breath sound and three shots, picked at random and never the same twice in a row; a harder hit gives a bigger shot. All of it is inside the page; credits in [SOUNDS.md](SOUNDS.md), and `sounds.html` plays each one.

**What if they could see?** A practice match without sealing, offered by one button on a practice result (not in a replay or a live match). One of the rival gang looks over your shoulder with a mirror: the rival boss sees what your gang loads and loads one chamber earlier. Same rules, odds and draw, and the rival's chamber is fixed before the random number. The screen says NOT SEALED, the envelopes are open and nothing is fingerprinted. In 9,000 simulated matches of exactly this mode per case, the rival won 72% to 74% (about 73%; about 52% without the quick-draw double). "Now seal it" then plays an ordinary sealed match.

**Watch a real duel.** The start page has three ways in: "Play now" (practice: now, unlimited), "Join high noon" (below) and "Watch a real duel", a replay of real match 1 on BNB testnet (28 Dec 2026, Chainlink VRF, calls by 12 simulated fans). The page holds the recorded seeds, picks and results, runs them through the same rules and shows the duel. It plays only if every round comes out as recorded. While it plays, the lit steps link to the transactions. After it: the four steps, the transaction links and a link to check the match in the browser. The page itself sends nothing. To add a later match, add one record to `<script id="records">` (same fields: seeds, picks, results, transactions).

**Join high noon.** A live match with a real draw on BNB testnet, run by a small robot. Its source is not in this repository yet. No wallet, no money; 7 to 12 minutes from joining to the result. You seal your calls in the browser; the robot cannot read them before high noon. 3 simulated fans play across from the first visitor. The robot's address is fixed in `index.html`, it answers only the published site, and the page sends nothing until the button is pressed (`join.js`, next to the page, is loaded then). 100 duels a day, the last of them kept for people who opened fewer than 2 that day; the start button and the join screen show how many are left, as the robot's status says. When they are used up, or the robot is off, out of test money or cannot be reached, the page says so in one line, and practice and the recorded duel work as always.

**Waiting for the seals.** A real match waits about four minutes for the sealed envelopes to open. Practice has no wait. Add `?wait=240` to the address to see the waiting scene: a pocket watch counts down between the fighters (`?late=20` also makes the result arrive after the target). It reads the clock, so it is right after a background tab. A real version passes the target time and a ready check to the same scene.

The crowd shows votes, not power: one figure per vote up to about a dozen, then slowly more, at most 40 a side, with the exact number on a counter. Fans arrive while you load; only the count is shown until the envelopes open.

## Sealing and privacy
- Each player's three calls are sealed together with SHA-256 and a random 32-byte secret; the random number is made after sealing.
- "Check it yourself" needs every envelope on the fingerprint list opened, checks each one, makes the round seeds again from the draw and replays all rounds. "Try to cheat" is caught.
- The other side cannot see your chamber on screen. Your own followers hear it: in a real version a spy among them could leak it.
- The practice check does not prove who the voters were, that nobody was added, or that the list was fixed before the number. A real version must publish the list on chain first.

## Simulation (9,000 matches per case, real logic script, you against the demo boss)
Run it with `node tests/sim.cjs even 9000`. Other cases: `always1`, `noorder`, `copy`, `peek`.

A draw counts as half a win.
| You | Wins |
| --- | --- |
| Any chamber, picked evenly or always the same | 50% to 51% (knockout 67%, draw 3%) |
| No order | 34% |
| Copying the enemy's chamber (needs to see it) | 50%, one match in four drawn |
| Peeking at the enemy's chamber and loading one before it | 73% |
| The same with quickDraw off | 53% |

So without the double damage, secrecy would hardly matter. About one round in nine has no shot at all.

Small against large gangs, both bosses picking evenly: 2 fans against 300 wins 53%, 5 against 300 52%, 20 against 300 51%, 150 against 150 50%. A tiny gang is unanimous more often, which helps it a little.

## Limits
Lines that say "practice" do not apply to live matches; those use the engine and its own [limits](engine/README.md).
- Team strength is a percentage, so a gang of one is always 100% agreed. A real event needs a minimum gang size and one vote per person.
- Practice runs in one browser. Its fans are simulated by the page, so developer tools can read or change what it decides.
- In practice the random number is made in your browser; nothing proves when envelopes were sealed.
- Practice seals with SHA-256 fingerprints. The engine uses time-lock encryption instead, so nobody has to come back to open an envelope.
- Frame times were measured in a headless browser, not on a real phone.

## Misuse and planned defences (not built)
- Fake accounts can steer a gang. Planned: one vote per wallet from a holder list fixed before the duel.
- Hiding a losing pick. Answered in the engine: there is no reveal step, every envelope opens by itself at a set time.
- Offensive or borrowed images. Planned: real communities join only with their team's permission, with review.
- Wallet pop-up fatigue. Planned: no pop-up each round.

## Next milestone
One duel between two real token communities, with their consent: a holder list for each side fixed on chain before the match (the engine already takes one, `voterRoot`), and the winner decided by holders instead of simulated fans. Before anything holds real value: an outside audit of the engine and the royalty template.

## Prior work and what is new
Prior work: the DUDEBOMB character and its daily random draws. New here: the duel, the gang and boss rules, the any-symbol fighter and the arena. Built with AI coding tools.

## License
MIT. Free for anyone, solo and indie developers included.

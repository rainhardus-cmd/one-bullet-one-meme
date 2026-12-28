# One Bullet. One Meme.

*Only one meme survives.*

**The engine is the entry. The duel is its demo.**

The DUDEBOMB draw engine lets a crowd make a secret choice together and get a result nobody can bend:

1. **Seal.** Every choice is locked before luck exists.
2. **Draw.** One random number, made only after sealing.
3. **Decide.** That number settles everything, step by step: when, what, how big, exactly how much.
4. **Check.** Anyone can redo the whole draw and catch a cheat.

Meme coin communities plan and vote in the open, so a rival can read the plan and act first. In this demo, a sheriff who sees the other side's sealed pick wins 73% of matches instead of 50%. That gap is what sealing protects. The same four steps fit fan votes, raffles without entry fees, and drop rates in small games.

The demo is a western revolver duel between two coin symbols, for example DUDEBOMB against BITCOIN. **[Play it here](https://rainhardus-cmd.github.io/one-bullet-one-meme/)** or open `index.html`: one file, no network, no wallet. Built for the BNB Privacy Hackathon, Four.meme track "Private Moves, Public Memes".

| Part | Where | State |
| --- | --- | --- |
| The engine | [`engine/`](engine/README.md) | Contracts, library and verifier work on a local chain with real drand data and a mock VRF. [Live on BNB testnet](engine/testnet/README.md) with verified source: a full match ran with the real Chainlink VRF. Not audited |
| Run it yourself | [`testnet/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/testnet/) | Run one whole match on BNB testnet with your own wallet and free test BNB, about 15 minutes. Built from `engine/web/trial.js` |
| Check the first real match | [`check/`](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) | One click, no wallet: your browser opens the 36 picks and works the result out again |
| What it hides, and what it does not | [`engine/THREAT-MODEL.md`](engine/THREAT-MODEL.md) | |
| The demo duel | `index.html` | Playable. Its random number and fans are still simulated in the browser; it is not connected to the engine yet |

## Rules: one bullet, high noon
- 100 HP each, up to 3 rounds. You are the sheriff of one posse.
- You make one choice: which of the six chambers gets the bullet. Keep it secret.
- Your posse loads its most-picked chamber (tie: the lower number). About 2 in 3 fans follow the sheriff; the rest choose alone. Both sides are decided before sealing.
- One spin turns both guns the same way. They pull together, chamber by chamber.
- When your bullet comes up: fire (two in three) or dodge (one in three). A shot hits unless the target is dodging on that very pull.
- Being hit does not cost you your turn. A round ends when both bullets have come up, or someone is at 0 HP. At most one shot per side per round.
- One chamber before theirs: a shot that comes exactly one pull before the enemy's bullet does double damage. It is automatic (`quickDraw: 2`; 1 turns it off).
- After 3 rounds higher HP wins. HP 0 ends the duel.

## Mechanism and numbers
- After sealing, one 32-byte random number is made. Separate tagged SHA-256 hashes of it give the spin (1 to 6, shared) and, for each side, fire or dodge, the power tier and the power. Words that would favour low numbers are thrown away, so there is no modulo bias.
- Power tiers, each a whole number with both ends included: Pop 20-30 (45%), Bang 31-45 (30%), Boom 46-65 (20%), Big Boom 66-80 (4%), JACKPOT 90-100 (1%). A higher tier starts one above the tier below; the jackpot starts at 90.
- Damage = power x (50% + 100% x share), share = the percentage of the posse on the chamber (callers / players, no other constant), x2 one pull early, rounded down once. At most 90; only the jackpot may reach 100.
- A real dodge avoids any power, the jackpot included. Because a side only dodges when its own bullet comes up, this happens only when both bullets are on the same pull.
- The demo enemy sheriff picks evenly and never sees your choice. Each round the fans on their own have a random favourite chamber.
- Numbers are in `CONFIG` inside `<script id="logic">`.

## Same steps as the DUDEBOMB vault
| The number decides | DUDEBOMB vault | This duel |
| --- | --- | --- |
| When | Which of 12 daily windows, if any | Which pull |
| What | Buy or sell | Fire or dodge |
| How big | One of 5 size tiers | One of 5 power tiers |
| Exactly | A size inside the tier | A number inside the tier |
| Limit | At most one draw order a day | One bullet a round |

The vault is separate, earlier work and its code is not part of this entry. It has no secret picks; sealing is new here. Damage numbers belong to the game.

## Tests
`node tests/checks.cjs` runs 35 logic checks: they cover the spin, outcomes and tier frequencies, hit and dodge rules, quick draw, caps, KO, replay and tampering. Browser runs cover four screen sizes, uploads, long names, a sandboxed frame, keyboard only and reduced motion.

## Any symbol
A fighter is a round symbol with shared limbs, gun, hat and effects. Pick a built-in (DUDEBOMB, BITCOIN, SOCK, CACTUS, BURNT TOAST) or use an image and a name of up to 12 letters. The image is cropped to a circle in your browser and never uploaded. The Bitcoin symbol is drawn here in SVG; the design is widely described as public domain. Made by DUDEBOMB, not affiliated with any other coin.

## One scene
From loading to the result the street stays on screen: tap a chamber to load your bullet, "Let's roll!" (seal, random number, both cylinders spin into the guns), standoff, pulls, result. Both fighters flinch or dodge with their feet planted. The posses watch from the balconies.

The crowd shows votes, not power: one figure per vote up to about a dozen, then slowly more, at most 40 a side, with the exact number on a counter. Fans arrive while you load; only the count is shown until the envelopes open.

## Sealing and privacy
- Each choice is sealed with SHA-256 and a random 32-byte secret; the random number is made after sealing.
- "Check it yourself" needs every envelope on the fingerprint list opened, checks each one, spins the guns again and replays the duel. "Try to cheat" is caught.
- The other side cannot see your chamber on screen. Your own followers hear it: in a real version a spy among them could leak it.
- The check does not prove who the voters were, that nobody was added, or that the list was fixed before the number. A real version must publish the list on chain first.

## Simulation (9,000 matches per case, real logic script, you against the demo sheriff)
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

Small against large posses, both sheriffs picking evenly: 2 fans against 300 wins 54%, 5 against 300 52%, 20 against 300 50%, 150 against 150 50%. A tiny posse is unanimous more often, which helps it a little.

## Limits
- Team strength is a percentage, so a posse of one is always 100% agreed. A real event needs a minimum posse size and one vote per person.
- One browser. Fans are simulated by the page, so developer tools can read or change what it decides.
- The random number is made in your browser; nothing proves when envelopes were sealed.
- The page still seals with SHA-256 fingerprints. The engine uses time-lock encryption instead, so nobody has to come back to open an envelope.
- Frame times were measured in a headless browser, not on a real phone.

## Misuse and planned defences (not built)
- Fake accounts can steer a posse. Planned: one vote per wallet from a holder list fixed before the duel.
- Hiding a losing pick. Answered in the engine: there is no reveal step, every envelope opens by itself at a set time.
- Offensive or borrowed images. Planned: real communities join only with their team's permission, with review.
- Wallet pop-up fatigue. Planned: no pop-up each round.
- Planned: connect this page to the engine on BNB testnet.

## Prior work and what is new
Prior work: the DUDEBOMB character and its daily random draws. New here: the duel, the posse and sheriff rules, the any-symbol fighter and the arena. Built with AI coding tools.

## License
MIT. Free for anyone, solo and indie developers included.

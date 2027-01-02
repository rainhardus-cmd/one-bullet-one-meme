# Slow Fuse 3: nobody learns who voted what

On BNB testnet since 2 January 2027: [cast a ballot](https://rainhardus-cmd.github.io/one-bullet-one-meme/vote/live.html). Not audited, not on mainnet.

## What changes

| | Slow Fuse 2 | Slow Fuse 3 |
|---|---|---|
| Who cast a ballot | public | hidden: one of all seats |
| Whether a holder voted at all | public | hidden |
| The choice, before drand's round | hidden | hidden |
| The choice, afterwards | public, with the voter's address | public, without a voter |
| Opening | 3.9M gas for each ballot | one cheap claim for the whole round; the pairing runs only to show that a claim is wrong |

## Seats

One vote = one seat. A seat costs a fixed number of tokens: supply / `seats` (a template parameter, 100 to 4000), fixed when the first seat is taken. A holder may take many seats; each has its own secret and casts its own ballot.

- `join(fresh[])` locks the tokens and puts each Semaphore identity commitment into a Merkle tree kept by the vault: fixed depth 12, Poseidon (the library deployed at 0x3333333C… on BNB Chain), empty leaves 0. Duplicate, zero and out-of-field commitments are refused, and so is a token that arrives with a fee taken off.
- `leave(indices[])`, seat owner only: clears the leaves, returns the tokens at once, the places are used again.
- Joining and leaving work at any time except while a round is voting. So all ballots of a round prove against one and the same list: a ballot does not show when its seat was taken or when its proof was made.
- `startRound()` leaves votePeriod / 3 for taking seats before the voting starts, so nobody can take a few, start a round and be alone in it.

## Ballot

`vote(n, u, c, nullifier, proof)`, sent by ANYONE (a relayer, a friend, a fresh wallet).

- Semaphore v4 Groth16 proof (their ceremony and verifier, depth 12). Scope = keccak(kind, chain, vault, n). Message = keccak(u, c). Both are hashed into the field as Semaphore does. So: one ballot for each seat and round, a relayer cannot change it, and a ballot delayed into another round is refused.
- The ballot is sealed as before: U = r·G2 on BN254, c in 0..3, choice = c XOR 2 bits of keccak(e(signature, U), context). Context = keccak(scope, nullifier): a copied U under another nullifier says something random.
- The vault stores keccak(u, c, nullifier) at the next index and emits everything.

Every accepted pair (U, c) still opens to exactly one choice, so a voter still cannot hide or damage a ballot.

## Counting

1. `light(n, signature)`: drand's key, checked with one pairing check.
2. `claim(n, options)`: two bits for each ballot, packed, with a bond (a twentieth of the pot, 0.05 to 0.5 BNB). The contract counts the four options from the bits.
3. For votePeriod / 3, at least 3 minutes: `refute(n, i, ballot, options)`. The contract opens ballot i itself with the full pairing (about 4M gas). If the claim said something else, it is void, half the bond goes to the sender and half into the pot, and anybody can claim again.
4. `settle()` after that window: most ballots win, exact ties are decided by drand's signature, the bond goes back. Below the quorum (1% of the seats that the supply allows) the pot stays, and no claim is needed.
5. If no claim stands 30 days after drand's round, or drand never publishes it, the round ends and the pot stays.

Everybody can compute the right claim: after drand's key all ballots are readable by everyone. One honest watcher is enough, and that is a new assumption: version 2 needed none.

Times: joining votePeriod / 3, voting 3 minutes to 7 days, drand's round 1 minute after voting closes, window votePeriod / 3.

## Votes never outnumber seats, although seats and tree use the same hash

A commitment is Poseidon(Ax, Ay) and a node is Poseidon(left, right), and Semaphore's circuit accepts a shorter way than 12 steps. So somebody can take two seats with the "commitments" Ax and Ay and vote with the node above them. That is one vote for two paid seats. To get a second vote from the same seats, Ax itself would have to be the hash of another known key: as hard as finding a collision. Beside an empty place, Poseidon(0, 1) is the commitment of the secret 0: one paid seat, one vote.

## What is not hidden

- Who takes how many seats, and when. Few seats hide little: you are one of the seats, no more.
- The sender and the time of a ballot. Use a relayer or a fresh wallet, and not ten ballots in one minute.
- The result, and so the choices themselves, without names. If all ballots say the same, everybody knows what each seat that voted said.
- A voter can still prove a vote to a buyer by giving away the seat's secret or the ballot's. Vote buying is not solved.
- Large holders still have more seats.

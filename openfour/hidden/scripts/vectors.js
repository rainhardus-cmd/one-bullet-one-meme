// Writes test/proofs.json: real proofs for the vault that test/Proof.t.sol puts at a fixed address.
import { readFileSync, writeFileSync } from 'node:fs';
import { seat, ballot, nullifierOf, tree } from '../lib/seat.js';
import { roundAt, scope, context, field } from '../lib/seal.js';

const file = (name) => new URL(`../${name}`, import.meta.url);
const files = { wasm: file('lib/semaphore/12.wasm').pathname, zkey: file('lib/semaphore/12.zkey').pathname };
const key = JSON.parse(readFileSync(file('test/seal.json'))).testKey.map(BigInt);
const where = { chainId: 31337, vault: '0x5104F05E00000000000000000000000000000001', n: 1 };
// five of them vote; the others only fill the vote up to its minimum
const seats = Array.from({ length: 16 }, (_, i) => i + 1).map((i) => seat(i.toString(16).padStart(64, '0')));
const commitments = seats.map((s) => s.commitment);
const drandRound = roundAt(1_800_000_000 + 86_400 / 3 + 86_400 + 60);
const options = [3, 3, 2, 0, 1];
const ballots = [];
for (const [i, mine] of [...seats.slice(0, 5), seats[0]].entries())
  ballots.push(await ballot({ mine, option: options[i] ?? 2, commitments, drandRound, where, files, key }));
const text = (_, v) => (typeof v === 'bigint' ? v.toString() : v);
const flat = (b) => [...b.u, b.c, b.nullifier, b.root, ...b.proof.a, ...b.proof.b.flat(), ...b.proof.c];
writeFileSync(file('test/proofs.json'), JSON.stringify({
  vault: where.vault, commitments, options, ballots: ballots.map(flat).flat(),
  roots: [0, 1, 2, 3, 5, 16].map((k) => tree(commitments.slice(0, k)).root),
  scope: scope(where), context: context({ ...where, nullifier: ballots[0].nullifier }), field: field(scope(where)),
  nullifier: nullifierOf(seats[0], where),
}, text, 1) + '\n');
process.exit(0); // snarkjs keeps its workers

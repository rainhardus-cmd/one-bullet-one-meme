// Browser and Node side of src/Seal.sol: seal a ballot, and read it once drand has published its round.
import { bn254 } from '@noble/curves/bn254';
import { expand_message_xmd } from '@noble/curves/abstract/hash-to-curve';
import { keccak_256 } from '@noble/hashes/sha3';

const { Fp, Fp12, Fr } = bn254.fields;
const G1 = bn254.G1.ProjectivePoint;
const G2 = bn254.G2.ProjectivePoint;
const P = Fp.ORDER;
const mod = (a) => ((a % P) + P) % P;

// drand sends the imaginary part first; the contract takes (x0, x1, y0, y1)
const PUBLIC_KEY =
  '07e1d1d335df83fa98462005690372c643340060d205306a9aa8106b6bd0b3820557ec32c2ad488e4d4f6008f89a346f18492092ccc0d594610de2732c8b808f' +
  '0095685ae3a85ba243747b1b2f426049010f6b73a0cf1d389351d5aaaa1047f6297d3a4f9749b33eb2d904c9d9ebf17224150ddd7abd7567a9bec6c74480ee0b';
const words = (hex) => hex.replace(/^0x/, '').match(/.{64}/g).map((w) => BigInt('0x' + w));
const [kx1, kx0, ky1, ky0] = words(PUBLIC_KEY);

/** drand's "evmnet" beacon: https://api.drand.sh/v2/beacons/evmnet/info */
export const EVMNET = { genesis: 1727521075, period: 3, key: [kx0, kx1, ky0, ky1] };

const g2 = ([x0, x1, y0, y1]) => {
  const point = G2.fromAffine({ x: { c0: x0, c1: x1 }, y: { c0: y0, c1: y1 } });
  point.assertValidity();
  return point;
};
const g2Words = (point) => {
  const { x, y } = point.toAffine();
  return [x.c0, x.c1, y.c0, y.c1];
};

export const roundTime = (round, net = EVMNET) => net.genesis + (Number(round) - 1) * net.period;
export const roundAt = (time, net = EVMNET) => Math.ceil((Number(time) - net.genesis) / net.period) + 1;

/** drand's answer for a round: 64 bytes as two numbers. */
export function parseSignature(hex) {
  if (!/^(0x)?[0-9a-f]{128}$/i.test(hex)) throw new Error('not a signature');
  return words(hex);
}

// RFC 9380 F.1 for y^2 = x^3 + 3, Z = 1. The constants are the ones in Seal.sol.
const C2 = (P - 1n) / 2n;
const C3 = 8815841940592487685674414971303048083897117035520822607866n;
const C4 = 7296080957279758407415468581752425029565437052432607887563012631548408736189n;
const root = (x) => {
  const g = mod(x * x * x + 3n);
  const y = Fp.pow(g, (P + 1n) / 4n);
  return mod(y * y) === g ? y : null;
};
function map(u) {
  let t1 = mod(4n * u * u);
  const t2 = mod(1n + t1);
  t1 = mod(1n - t1);
  const t3 = Fp.pow(mod(t1 * t2), P - 2n);
  const t4 = mod(mod(u * t1) * mod(t3 * C3));
  const x3 = mod(t2 * t2 * t3);
  for (const x of [mod(C2 - t4), mod(C2 + t4), mod(mod(x3 * x3) * C4 + 1n)]) {
    let y = root(x);
    if (y === null) continue;
    if ((y & 1n) !== (u & 1n)) y = mod(-y);
    return G1.fromAffine({ x, y });
  }
  throw new Error('map');
}

/** The point drand signs for a round. */
export function hashToPoint(round) {
  const be = new Uint8Array(8);
  new DataView(be.buffer).setBigUint64(0, BigInt(round));
  const dst = new TextEncoder().encode('BLS_SIG_BN254G1_XMD:KECCAK-256_SVDW_RO_NUL_');
  const bytes = expand_message_xmd(keccak_256(be), dst, 96, keccak_256);
  const element = (b) => mod(BigInt('0x' + Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('')));
  return map(element(bytes.subarray(0, 48))).add(map(element(bytes.subarray(48))));
}

export function isBeacon(round, signature, key = EVMNET.key) {
  try {
    const s = G1.fromAffine({ x: signature[0], y: signature[1] });
    s.assertValidity();
    return Fp12.eql(bn254.pairing(s, G2.BASE), bn254.pairing(hashToPoint(round), g2(key)));
  } catch {
    return false; // not a point
  }
}

// Pairing.sol leaves out a last power that noble takes, so take its inverse here.
const X = 4965661367192848881n;
const UNPOWER = Fr.inv(Fr.create(2n * X * (6n * X * X + 3n * X + 1n)));
const flat = (f) => [f.c0, f.c1].flatMap((a) => [a.c0, a.c1, a.c2]).flatMap((a) => [a.c0, a.c1]);
/** What Pairing.sol returns, twelve words. */
export const pairingWords = ([x, y], q) =>
  flat(bn254.pairing(G1.fromAffine({ x, y }).multiply(UNPOWER), g2(q)));
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const bytesOf = (hex) => Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
const keccakWords = (list) =>
  BigInt('0x' + Array.from(keccak_256(bytesOf(list.map(word).join(''))), (v) => v.toString(16).padStart(2, '0')).join(''));
const mask = (k, context) => Number(keccakWords([...k, context]) & 3n);

const kind = BigInt('0x' + Array.from(new TextEncoder().encode('slow-fuse.v3'), (v) => v.toString(16)).join('').padEnd(64, '0'));

/** What a seat's proof signs: keccak of the sealed ballot. */
export const message = ({ u, c }) => keccakWords([...u.map(BigInt), BigInt(c)]);
/** What the vault keeps of a ballot. */
export const ballotId = ({ u, c, nullifier }) => keccakWords([...u.map(BigInt), BigInt(c), BigInt(nullifier)]);
/** Same as SlowFuse.scope(n). */
export const scope = ({ chainId, vault, n }) => keccakWords([kind, BigInt(chainId), BigInt(vault), BigInt(n)]);
/** Same as SlowFuse.context(n, nullifier). */
export const context = ({ nullifier, ...where }) => keccakWords([scope(where), BigInt(nullifier)]);
/** As Semaphore hashes a message or a scope into its field. */
export const field = (value) => keccakWords([BigInt(value)]) >> 8n;

/** Seal a choice (0 to 3) until a drand round. `secret` is only for tests: leave it out. */
export function seal(option, round, ctx, { key = EVMNET.key, secret } = {}) {
  if (!Number.isInteger(option) || option < 0 || option > 3) throw new Error('option');
  const r = secret ?? BigInt('0x' + Array.from(bn254.utils.randomPrivateKey(), (v) => v.toString(16).padStart(2, '0')).join(''));
  const k = bn254.pairing(hashToPoint(round), g2(key).multiply(Fr.create(r * UNPOWER)));
  return { u: g2Words(G2.BASE.multiply(r)), c: option ^ mask(flat(k), ctx) };
}

/** Read a ballot with drand's signature for its round. Needs nothing from the voter. */
export function read({ u, c }, signature, ctx) {
  if (![0, 1, 2, 3].includes(Number(c))) throw new Error('not a ballot');
  return Number(c) ^ mask(pairingWords(signature, u), ctx);
}

export async function fetchSignature(round, fetcher = fetch) {
  const path = `/v2/beacons/evmnet/rounds/${round}`;
  let failure;
  for (const host of ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh']) {
    try {
      const answer = await fetcher(host + path);
      if (!answer.ok) throw new Error(`drand answered ${answer.status}`);
      const signature = parseSignature((await answer.json()).signature);
      if (!isBeacon(round, signature)) throw new Error('drand sent a signature that does not fit');
      return signature;
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

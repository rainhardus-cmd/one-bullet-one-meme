// TEST ONLY. tlock's encryption as in tlock-js 0.9.0, but it also returns sigma, so that a test can open
// envelopes for a drand round that has no signature yet. test/open.test.js checks it against tlock-js.
import { bls12_381 } from '../../engine/node_modules/@noble/curves/bls12-381.js';
import { sha256 } from '../../engine/node_modules/@noble/hashes/sha256.js';
import { getBytes, hexlify, concat, randomBytes, toUtf8Bytes } from '../../engine/node_modules/ethers/lib.esm/index.js';
import ibe from '../../engine/node_modules/tlock-js/crypto/ibe.js';
import { QUICKNET } from '../../engine/lib-js/drand.js';

const hash = (...parts) => sha256(getBytes(concat(parts)));
const xor = (a, b) => a.map((byte, i) => byte ^ b[i]);

export async function seal(round, message, sigma = randomBytes(32)) {
  const id = new Uint8Array(8);
  new DataView(id.buffer).setBigUint64(0, BigInt(round));
  const q = bls12_381.G1.hashToCurve(sha256(id), { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' });
  const gid = bls12_381.pairing(q, bls12_381.G2.ProjectivePoint.fromHex(QUICKNET.publicKey));
  const h = hash(toUtf8Bytes('IBE-H3'), sigma, message);
  let r;
  for (let i = 1; r === undefined; i++) {
    const data = hash(Uint8Array.of(i, 0), h);
    data[0] >>= 1;
    const k = BigInt(hexlify(data));
    if (k < bls12_381.fields.Fr.ORDER) r = k;
  }
  const u = bls12_381.G2.ProjectivePoint.BASE.multiply(r).toRawBytes();
  const v = xor(sigma, ibe.gtToHash(bls12_381.fields.Fp12.pow(gid, r), 32));
  const w = xor(message, hash(toUtf8Bytes('IBE-H4'), sigma));
  return { ciphertext: concat([u, v, w]), sigma: hexlify(sigma) };
}

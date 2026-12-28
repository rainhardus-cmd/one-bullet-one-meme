// drand quicknet: pinned parameters, beacon checking and the IBE primitive from tlock-js.
import { bls12_381 } from '@noble/curves/bls12-381';
import { sha256 } from '@noble/hashes/sha256';
import { Buffer } from 'buffer';
import ibe from 'tlock-js/crypto/ibe.js';

export const QUICKNET = Object.freeze({
  chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  publicKey: '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  genesis: 1692803367,
  period: 3,
  urls: ['https://api.drand.sh', 'https://drand.cloudflare.com'],
});
const DST_G1 = 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_';
export const CIPHERTEXT_LENGTH = 160;

export const roundTime = round => QUICKNET.genesis + (Number(round) - 1) * QUICKNET.period;
export const roundAtOrAfter = time => Math.ceil((time - QUICKNET.genesis) / QUICKNET.period) + 1;

function roundId(round) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(round));
  return sha256(bytes);
}
const fromHex = hex => Uint8Array.from(Buffer.from(hex.replace(/^0x/, ''), 'hex'));

/** True only if this is the League of Entropy's signature for this round. */
export function verifyBeacon(round, signature) {
  try {
    const sig = bls12_381.G1.ProjectivePoint.fromHex(fromHex(signature));
    sig.assertValidity();
    if (sig.toHex(true) !== signature) return false; // one encoding only: the bytes go into the seed
    const message = bls12_381.G1.hashToCurve(roundId(round), { DST: DST_G1 });
    const left = bls12_381.pairing(message, bls12_381.G2.ProjectivePoint.fromHex(fromHex(QUICKNET.publicKey)));
    const right = bls12_381.pairing(sig, bls12_381.G2.ProjectivePoint.BASE);
    return bls12_381.fields.Fp12.eql(left, right);
  } catch {
    return false;
  }
}

/** The round's signature, from any of the URLs. Checked against the pinned key, so a server cannot lie. */
export async function fetchBeacon(round, urls = QUICKNET.urls) {
  const errors = [];
  for (const url of urls) {
    try {
      const res = await fetch(`${url}/${QUICKNET.chainHash}/public/${round}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { signature } = await res.json();
      if (!verifyBeacon(round, signature)) throw new Error('bad signature');
      return signature;
    } catch (err) {
      errors.push(`${url}: ${err.message}`);
    }
  }
  throw new Error(`no drand beacon for round ${round} (${errors.join('; ')})`);
}

/** 32 bytes -> 160 bytes (U, V, W) that open only with the signature of `round`. */
export async function encrypt32(round, message) {
  if (message.length !== 32) throw new Error('message must be 32 bytes');
  const c = await ibe.encryptOnG2RFC9380(Buffer.from(QUICKNET.publicKey, 'hex'), roundId(round), Buffer.from(message));
  return Uint8Array.from(Buffer.concat([c.U, c.V, c.W]));
}

/** The 32 bytes, or null if the envelope is not a sound ciphertext for this signature. */
export async function decrypt32(signature, ciphertext) {
  if (ciphertext.length !== CIPHERTEXT_LENGTH) return null;
  try {
    return Uint8Array.from(await ibe.decryptOnG2(Buffer.from(fromHex(signature)), {
      U: Buffer.from(ciphertext.slice(0, 96)),
      V: Buffer.from(ciphertext.slice(96, 128)),
      W: Buffer.from(ciphertext.slice(128)),
    }));
  } catch {
    return null;
  }
}

// What is inside an envelope, and who may have written it.
import { AbiCoder, getBytes, keccak256, toUtf8Bytes } from 'ethers';
import { encrypt32, decrypt32 } from './drand.js';

const PLAIN_VERSION = 1;
const BIND = keccak256(toUtf8Bytes('SealDrawEngine.bind.v1'));
export const ENVELOPE_TYPES = {
  Envelope: [
    { name: 'roundId', type: 'uint256' },
    { name: 'side', type: 'uint8' },
    { name: 'ciphertextHash', type: 'bytes32' },
  ],
};
export const domain = (chainId, engine) => ({ name: 'SealDrawEngine', version: '1', chainId, verifyingContract: engine });

/** context: { chainId, engine, matchId, roundId, index, drandRound } as read from the chain. */
export function bindTag(context, side, voter) {
  const { chainId, engine, matchId, roundId, index, drandRound } = context;
  return getBytes(keccak256(AbiCoder.defaultAbiCoder().encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'uint256', 'uint8', 'uint64', 'uint8', 'address'],
    [BIND, chainId, engine, matchId, roundId, index, drandRound, side, voter],
  ))).slice(0, 16);
}

/** 32 bytes: version, side, option, 13 salt bytes, 16 bytes binding it to this voter and round. */
export function plaintext(context, side, voter, option, salt = crypto.getRandomValues(new Uint8Array(13))) {
  if (salt.length !== 13) throw new Error('salt must be 13 bytes');
  const out = new Uint8Array(32);
  out.set([PLAIN_VERSION, side, option]);
  out.set(salt, 3);
  out.set(bindTag(context, side, voter), 16);
  return out;
}

/** Encrypt and sign one choice. `signer` is any ethers signer; a fresh key made in the browser will do. */
export async function sealEnvelope({ context, signer, side, option, proof = [] }) {
  const voter = await signer.getAddress();
  const ciphertext = await encrypt32(context.drandRound, plaintext(context, side, voter, option));
  const signature = await signer.signTypedData(domain(context.chainId, context.engine), ENVELOPE_TYPES, {
    roundId: context.roundId, side, ciphertextHash: keccak256(ciphertext),
  });
  return { voter, side, ciphertext, signature, proof };
}

/** The fixed rule for every envelope on chain: { option } or { spoiled: reason }. */
export async function openEnvelope(context, options, { voter, side, ciphertext }, signature) {
  const p = await decrypt32(signature, getBytes(ciphertext));
  if (!p) return { spoiled: 'cannot decrypt' };
  if (p[0] !== PLAIN_VERSION) return { spoiled: 'unknown version' };
  const tag = bindTag(context, side, voter);
  if (!tag.every((byte, i) => p[16 + i] === byte)) return { spoiled: 'sealed for another voter or round' };
  if (p[1] !== side) return { spoiled: 'side does not match' };
  if (p[2] >= options) return { spoiled: 'no such option' };
  return { option: p[2] };
}

/**
 * One action for a whole match: one envelope per round the player picks in. options[i] belongs to
 * contexts[i]; leave it null or undefined to sit that round out. A key held by the page signs them all
 * without asking; a wallet would ask once per envelope.
 */
export async function sealMatch({ contexts, signer, side, options, proof = [] }) {
  const sealed = [];
  for (const [i, context] of contexts.entries()) {
    if (options[i] === null || options[i] === undefined) continue;
    sealed.push({ roundId: context.roundId, envelope: await sealEnvelope({ context, signer, side, option: options[i], proof }) });
  }
  return sealed;
}

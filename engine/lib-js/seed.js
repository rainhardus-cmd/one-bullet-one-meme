// The seed the rules get. Same as SealDrawEngine.vrfSeed and finalSeed.
import { AbiCoder, keccak256, toUtf8Bytes } from 'ethers';

const coder = AbiCoder.defaultAbiCoder();
const VRF_DOMAIN = keccak256(toUtf8Bytes('SealDrawEngine.vrf.v2'));
const SEED_DOMAIN = keccak256(toUtf8Bytes('SealDrawEngine.seed.v2'));

export function vrfSeed({ chainId, engine, roundId }, word, envelopeHash) {
  return keccak256(coder.encode(['bytes32', 'uint256', 'address', 'uint256', 'uint256', 'bytes32'],
    [VRF_DOMAIN, chainId, engine, roundId, word, envelopeHash]));
}

/** signature: drand's signature for the round's R, 96 hex characters. Verify it before use. */
export function finalSeed(context, word, envelopeHash, signature) {
  return keccak256(coder.encode(['bytes32', 'bytes32', 'bytes32'],
    [SEED_DOMAIN, vrfSeed(context, word, envelopeHash), keccak256(`0x${signature}`)]));
}

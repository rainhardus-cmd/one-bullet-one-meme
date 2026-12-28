// The off-chain half of opening: sigma, from the ciphertext and drand's signature for round R.
import { bls12_381 } from '../../engine/node_modules/@noble/curves/bls12-381.js';
import ibe from '../../engine/node_modules/tlock-js/crypto/ibe.js';
import { getBytes, hexlify } from '../../engine/node_modules/ethers/lib.esm/index.js';

/** 32 bytes to pass to SealedRoyalty.open. The contract rejects a wrong one, so nobody has to be trusted. */
export function sigmaFor(signature, ciphertext) {
  const c = getBytes(ciphertext);
  const g1 = bls12_381.G1.ProjectivePoint.fromHex(signature.replace(/^0x/, ''));
  const u = bls12_381.G2.ProjectivePoint.fromHex(c.slice(0, 96));
  const mask = ibe.gtToHash(bls12_381.pairing(g1, u), 32);
  return hexlify(c.slice(96, 128).map((byte, i) => byte ^ mask[i]));
}

/** Open every vote of round n that is still closed. `royalty` is an ethers contract with a signer. */
export async function openAll(royalty, n, signature, fromBlock = 0) {
  let opened = 0;
  for (const log of await royalty.queryFilter(royalty.filters.Voted(n), fromBlock)) {
    const { voter, ciphertext } = log.args;
    if ((await royalty.votes(n, voter)).weight === 0n) continue;
    try {
      await (await royalty.open(n, voter, ciphertext, sigmaFor(signature, ciphertext))).wait();
      ++opened;
    } catch (err) {
      console.log(`not opened: ${voter}: ${err.shortMessage ?? err.message}`); // a spoiled envelope
    }
  }
  return opened;
}

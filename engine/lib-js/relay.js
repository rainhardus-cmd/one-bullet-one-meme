// Operator side: send envelopes in batches. Anyone can run this; the contract checks each signature.
import { Contract, hexlify } from 'ethers';
import { ENGINE_ABI } from './abi.js';

export async function submitBatches({ signer, engine, roundId, envelopes, batchSize = 100 }) {
  const contract = new Contract(engine, ENGINE_ABI, signer);
  const receipts = [];
  for (let i = 0; i < envelopes.length; i += batchSize) {
    const batch = envelopes.slice(i, i + batchSize).map(e => ({ ...e, ciphertext: hexlify(e.ciphertext) }));
    const tx = await contract.submit(roundId, batch);
    receipts.push(await tx.wait());
  }
  return receipts;
}

/**
 * Ask for a round's number. The fee depends on the transaction's gas price, so a gas estimate made
 * without that price is too low. Price and limit are therefore both set here.
 */
export async function drawRound({ signer, engine, roundId, gasPrice }) {
  const price = gasPrice ?? (await signer.provider.getFeeData()).gasPrice;
  const tx = await new Contract(engine, ENGINE_ABI, signer).draw(roundId, { gasPrice: price, gasLimit: 500_000 });
  return tx.wait();
}

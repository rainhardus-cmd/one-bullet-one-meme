// Operator side: send envelopes in batches. Anyone can run this; the contract checks each signature.
import { Contract, hexlify } from 'ethers';
import { ENGINE_ABI } from './abi.js';

/** What sealMatch and sealEnvelope need, for every round of a match, read from the chain. */
export async function matchContexts({ provider, engine, matchId }) {
  const contract = new Contract(engine, ENGINE_ABI, provider);
  const chainId = Number((await provider.getNetwork()).chainId);
  const match = await contract.getMatch(matchId);
  return Promise.all(Array.from({ length: Number(match.rounds) }, async (_, i) => {
    const roundId = Number(match.firstRound) + i;
    const round = await contract.getRound(roundId);
    return { chainId, engine, matchId: Number(matchId), roundId, index: i + 1, drandRound: Number(round.drandRound) };
  }));
}

const asCalldata = e => ({ ...e, ciphertext: hexlify(e.ciphertext) });

/** The two arguments of submitMany for envelopes as sealMatch returns them. */
export function submitArgs(sealed) {
  const rounds = Map.groupBy(sealed, s => s.roundId);
  return [[...rounds.keys()], [...rounds.values()].map(list => list.map(s => asCalldata(s.envelope)))];
}

/**
 * Send envelopes of several rounds, as sealMatch returns them (from any number of players), with at most
 * batchSize envelopes in a transaction. The rounds must all be open, as rounds sharing a window are.
 */
export async function submitMatch({ signer, engine, sealed, batchSize = 100 }) {
  const contract = new Contract(engine, ENGINE_ABI, signer);
  const receipts = [];
  for (let i = 0; i < sealed.length; i += batchSize) {
    const tx = await contract.submitMany(...submitArgs(sealed.slice(i, i + batchSize)));
    receipts.push(await tx.wait());
  }
  return receipts;
}

export async function submitBatches({ signer, engine, roundId, envelopes, batchSize = 100 }) {
  const contract = new Contract(engine, ENGINE_ABI, signer);
  const receipts = [];
  for (let i = 0; i < envelopes.length; i += batchSize) {
    const batch = envelopes.slice(i, i + batchSize).map(asCalldata);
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

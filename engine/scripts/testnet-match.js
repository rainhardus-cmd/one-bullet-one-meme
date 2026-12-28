// Prepares the calls for one test match. It reads the chain and drand only. It never sends anything
// and never touches a wallet key: you send what it prints with `cast send` and your own keystore.
//   node scripts/testnet-match.js open <rpc> <engine> <duelRules>
//   node scripts/testnet-match.js envelopes <rpc> <engine> <roundId>
// The test voters' envelope keys are made fresh in memory, sign one envelope each and are dropped.
import { Contract, Interface, JsonRpcProvider, Wallet, ZeroHash, formatEther, hexlify } from 'ethers';
import { ENGINE_ABI, roundAtOrAfter, sealEnvelope } from '../lib-js/index.js';

const [command, rpc, engine, target] = process.argv.slice(2);
if (!target || !['open', 'envelopes'].includes(command)) {
  console.error('usage: testnet-match.js open <rpc> <engine> <duelRules> | envelopes <rpc> <engine> <roundId>');
  process.exit(3);
}
const provider = new JsonRpcProvider(rpc);
const contract = new Contract(engine, ENGINE_ABI, provider);
const { chainId } = await provider.getNetwork();

if (command === 'open') {
  const now = (await provider.getBlock('latest')).timestamp;
  const closeAt = now + 900; // 15 minutes to seal and send
  const drandRound = roundAtOrAfter(closeAt + 720); // draw() is accepted for 10 minutes after closeAt
  const wrapper = new Contract(await contract.wrapper(),
    ['function estimateRequestPriceNative(uint32,uint32,uint256) view returns (uint256)'], provider);
  const value = await wrapper.estimateRequestPriceNative(100_000, 1, 3_000_000_000n) * 12n / 10n; // cap: 3 gwei
  console.log(`cast send ${engine} "openMatch(address,bytes32,uint64,(uint40,uint40,uint64)[])" ${target} ${ZeroHash} 3000000000 "[(${now},${closeAt},${drandRound})]" --value ${value} --rpc-url ${rpc} --account deployer`);
  console.log(`# value: ${formatEther(value)} BNB VRF budget, unused part comes back with refund()`);
  console.log(`# envelopes close at ${new Date(closeAt * 1000).toISOString()}; send draw() within 10 minutes after that`);
} else {
  const round = await contract.getRound(target);
  const context = { chainId: Number(chainId), engine, matchId: Number(round.matchId), roundId: Number(target),
    index: Number(round.index), drandRound: Number(round.drandRound) };
  const envelopes = [];
  for (const [side, option] of [[0, 2], [0, 2], [0, 4], [1, 3], [1, 0], [1, 0]]) {
    const e = await sealEnvelope({ context, signer: Wallet.createRandom(), side, option });
    envelopes.push({ ...e, ciphertext: hexlify(e.ciphertext) });
  }
  const data = new Interface(ENGINE_ABI).encodeFunctionData('submit', [target, envelopes]);
  console.log(`cast send ${engine} ${data} --rpc-url ${rpc} --account deployer`);
}

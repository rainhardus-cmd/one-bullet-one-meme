// Checks what we say about the two rounds on BNB testnet, with public nodes and drand only. It sends nothing and needs no key.
//   npm ci && npm ci --prefix ../../engine && npm run verify:testnet
// It does not ask our robot or our page. It opens every ballot itself with the key that it gets from drand.
import { Contract, FetchRequest, Interface, JsonRpcProvider, formatEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { context, fetchSignature, isBeacon, read } from '../lib/seal.js';

const TEMPLATE = '0xB7490a2736ec68407c93069B8c255104179e86AD', TOKEN = '0xE81b3cF8D7B06EA15d7B00DeFc44b2329853f7D0';
const VAULT = '0x67D241f7BF8Dd8d24a5ca22bA0565323Fc0C2C79', DEAD = '0x000000000000000000000000000000000000dEaD';
const NAMES = ['keep', 'buy and burn', 'holders', 'community'];
const LAUNCH = '0xe513285acbac806db05f0d60e6ca6ac2712d564f52f5b81e92a83bdb83a54254';
const ROUNDS = [
  { n: 1, start: '0x406d37507d681ee9c1bc00e4444e05a7e2daec53e15b7ba7155bf170604b1863',
    votes: ['0xcadd25a54b37ae79c5318d2d21912192e4ab4122e00c6553e4230e0048b273b1', '0x3aff3f0bb999031ad30d3ac9ebb6919e4f722afaafb33ab986f63159bd3c5601', '0x47ce6cc29ed9d55ba1f13c9ab61eb40dbedd1a748bfdcbd9ee472409ce931c6f'],
    claim: '0x287063da1fc4b56e56c9e25b27fdbbade6083d1ab90ad96794a982512d808906', settle: '0xd7f0224e073851e1ffd2cec326e3f978624ef2b6dfafc0ba7514df7c8fdf5602',
    burn: '0x160ca81c671bbd8fede888b0096d5656d12b37ac37786be39ca4bb2993a99373' },
  { n: 2, start: '0x9dec831d600efe9ae3fe9907055e98ee8fab53e762807b9f3303a56164bc03e1',
    votes: ['0x655d3379099d805be481eef48339f5670360b8bf5e377b9e10054077be8f3a40', '0x838f124c9a0b54333bfb6c36b89284b481c21bf4aa190401a532c083ce064682', '0x48ba54c26fd78506c90f058589c7c2600d43f198e855fa9bd632f3db10a27e3a'],
    wrong: '0x35d1aa4e776cab7632a5c7092f0e450038edb2e2339a1abd73cb7a7d45518965', refute: '0xa76f1ec8d1f5cdbc6faea2cc9be116190e520e1553da008504f67eca3f55c56d',
    claim: '0x5eae9fffebde8e716a74670d740daa2a9bc5a4f4622a52b9f6efd16c781d010d', settle: '0xa19a0ca10c900bf4bf2ae935b24d6a6b5f5650e2a667613a58682ba826a952df',
    burn: '0xd630be74412a1ede713f732e57cb72d9868b56f225fb9aa21a40b463b9a4fe81' },
];
const events = new Interface([
  'event Received(address indexed sender, uint256 amount)',
  'event RoundStarted(uint256 indexed n, uint64 drandRound, uint256 freezeAt, uint256 closeAt)',
  'event Voted(uint256 indexed n, uint256 indexed index, uint256 nullifier, uint256[4] u, uint8 c)',
  'event Claimed(uint256 indexed n, address indexed by, uint256[4] count, bytes32[] options)',
  'event Refuted(uint256 indexed n, uint256 indexed index, uint8 option, address indexed by)',
  'event Settled(uint256 indexed n, uint8 option, uint256 amount, bool done)',
  'event Burned(uint256 spent, uint256 minOut)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

const request = new FetchRequest(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com');
request.timeout = 20_000;
const provider = new JsonRpcProvider(request, 97, { staticNetwork: true });
let bad = 0;
const check = (what, ok) => { console.log(ok ? 'ok   ' : 'WRONG', what); if (!ok) bad++; };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
async function found(hash, name, from = VAULT) {
  const receipt = await provider.getTransactionReceipt(hash);
  if (!receipt) throw new Error(`the node does not know ${hash}; try another one with RPC=...`);
  const all = receipt.logs.filter((log) => same(log.address, from)).map((log) => events.parseLog(log)).filter((event) => event?.name === name);
  return { receipt, all, event: all[0]?.args };
}

console.log('The vault');
const code = await provider.getCode(VAULT);
check('is a clone that runs the template and nothing else', same(code, `0x363d3d373d3d3d363d73${TEMPLATE.slice(2)}5af43d82803e903d91602b57fd5bf3`));
const sourcify = await fetch(`https://sourcify.dev/server/v2/contract/97/${TEMPLATE}`).then((r) => r.json()).catch(() => null);
if (sourcify) check("the template's source is verified by Sourcify", /match/.test(sourcify.match ?? ''));
else console.log('skip  Sourcify does not answer');
const founder = await new Contract(TOKEN, ['function founder() view returns (address)'], provider).founder();
const forward = new Contract(founder, ['function clonedVault() view returns (address)', 'function template() view returns (address)'], provider);
check("the token pays its founder share to OpenFour's ForwardVault, and that is bound to this vault", same(await forward.clonedVault(), VAULT) && same(await forward.template(), TEMPLATE));
const launch = await found(LAUNCH, 'Received');
check(`the first royalty came from there when the token reached the pool: ${formatEther(launch.event?.amount ?? 0)} BNB`, same(launch.event?.sender, founder));

for (const round of ROUNDS) {
  console.log(`Round ${round.n}`);
  const { event: start } = await found(round.start, 'RoundStarted');
  const signature = await fetchSignature(start.drandRound);
  check(`drand gives the key of its round ${start.drandRound}, and its public key confirms it`, isBeacon(start.drandRound, signature));
  const choices = [], senders = new Set();
  let early = true;
  for (const hash of round.votes) {
    const { receipt, event } = await found(hash, 'Voted');
    senders.add(receipt.from);
    early &&= (await provider.getBlock(receipt.blockNumber)).timestamp <= Number(start.closeAt);
    const ctx = context({ chainId: 97, vault: VAULT, n: round.n, nullifier: event.nullifier });
    choices[Number(event.index)] = read({ u: [...event.u], c: Number(event.c) }, signature, ctx);
  }
  check(`${choices.length} ballots were on the chain before voting closed, all sent by one relayer, not by the voters`, early && senders.size === 1 && choices.length === round.votes.length);
  const count = [0, 1, 2, 3].map((o) => choices.filter((x) => x === o).length), text = (c) => c.map((x, i) => `${x} ${NAMES[i]}`).join(', ');
  if (round.wrong) {
    const wrong = await found(round.wrong, 'Claimed'), { event: refuted, receipt } = await found(round.refute, 'Refuted');
    check(`a wrong count was claimed: ${text(wrong.event.count.map(Number))}`, String(wrong.event.count) !== String(count));
    check(`the vault opened ballot ${Number(refuted.index) + 1} itself (${Number(receipt.gasUsed).toLocaleString('en')} gas) and read what we read: ${NAMES[Number(refuted.option)]}`, choices[Number(refuted.index)] === Number(refuted.option));
  }
  const claim = await found(round.claim, 'Claimed');
  check(`we open the ballots ourselves and count the same as the chain: ${text(count)}`, String(claim.event.count) === String(count));
  const settled = await found(round.settle, 'Settled');
  check(`the option with the most ballots won: ${NAMES[Number(settled.event.option)]}, ${formatEther(settled.event.amount)} BNB`, count[Number(settled.event.option)] === Math.max(...count) && count.filter((x) => x === Math.max(...count)).length === 1);
  const burn = await found(round.burn, 'Burned'), gone = (await found(round.burn, 'Transfer', TOKEN)).all.filter((e) => same(e.args.to, DEAD)).reduce((sum, e) => sum + e.args.value, 0n);
  check(`a first slice of ${formatEther(burn.event?.spent ?? 0)} BNB bought ${Math.round(Number(formatEther(gone))).toLocaleString('en')} tokens, and they are burned`, gone > 0n);
}
provider.destroy();
console.log(bad ? `${bad} checks FAILED` : 'Everything is as we say. The voters in both rounds were ours.');
process.exitCode = bad ? 1 : 0;

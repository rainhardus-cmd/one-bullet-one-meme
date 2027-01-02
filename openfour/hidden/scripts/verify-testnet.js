// Checks what we say about the rounds on BNB testnet, with public nodes and drand only. It sends nothing and needs no key.
//   npm ci && npm run verify:testnet
// It does not ask our robot or our page. It opens every ballot itself with the key that it gets from drand.
import { Contract, FetchRequest, Interface, JsonRpcProvider, formatEther } from 'ethers';
import { context, fetchSignature, isBeacon, read } from '../lib/seal.js';

const DEAD = '0x000000000000000000000000000000000000dEaD';
const NAMES = ['keep', 'buy and burn', 'holders', 'community'];
// Three vaults, the newest first. `launch` is the payment of the first royalty.
const VAULTS = [{
  name: 'The vault in use: 16 seats at least, and a deposit without an upper limit', template: '0x4df2dc026179E5dF01CB3185AAE7033BdEB6a90c', token: '0x7d88EF672CD26151cB67FE963648bdbd2D902f19', vault: '0x435057315A46d790e7b6485f93B50b4D7A5Ac888',
  launch: '0xf27fc764a40836c6e8332945d2e31df7cb19c5ae40fb83a4d694367788a222d5', rounds: [
  { n: 1, note: 'one ballot of ours, cast on the published page', start: '0xf7e2e75ce54394845f67adc04aa45493ce0b75fb0bd64b8cc059cb8dd263cf97', votes: ['0x100e98aaab3f8903f311df8678271791cb80e076924d1e10523bcbdd16bdf0bc'], claim: '0x8fdcf292937e5b3f90491953d2db5a482220c089533435d83bb545baabf4a382', settle: '0xed0f5a13d5649dc72ac55b2e65dc7ea56c59de145e27d36662fb7d6a71e409f2' },
  ],
}, {
  name: 'The vault before it, with the rule of 16 seats', template: '0xB3f79eDf6E515762933bdEE417d464cae8955444', token: '0x4582EA67F194DDed8F43E51eE3050Def88Eb1b2C', vault: '0x3b012029d0fa27A29e4aAAd3581E6DfE0c8D4051',
  launch: '0x0ac582e35a6f2f1a1193f3d3eee9dd4cad883030253fb88db4a9dbdc61bee1fe', rounds: [
  { n: 1, note: 'counted wrongly on purpose, and caught by scripts/watch.js without our robot', start: '0x5dfaa41db7d173d410314d04318e3874c71eec3ccbdd3bb9d275f73a5c46ed8e',
    votes: ['0x6cb2afbf13b8ffead32be200d53576c470906f50f047c786fe282c01d3517261', '0xbceb3e2325315eb7c8191e1a2996228dbc4010f9327f7c2b26b99d05209a390f', '0x8527779bb5facf0e0782bb8018ffe0649d2f85b9cb00ba2f657c38bcbebe2325', '0x5913d43206818130a00f24bb2394437546ac541073a2ce53b827513051fbfc90', '0xe71268ee9bf7a4aeeb488099dcf9f493f67e712908da1fbe86df5f6b0326d0f0', '0x96723210a3022d667f3ccf9caac688ac35f7972434259f484f3fa33415505870', '0x47df4899eda7caff33d228c1cd195ffc4ab7b8af6f24aadfd8dc59482a65b297', '0x2c1f422b8241793d40ce829467e6bf068e4ab7e58f373a58c9eacaa3c09507f1', '0x278b710ab279cc5444c806fc8455535dd047604feb991eeaf316164b60e73972', '0x6e274565f4f90d29a9f76e2f24031d753093ad8887e094697800e2eb996adc5e', '0x52e01bea1cb31fb45fa64ac95e3cef67c464073d4450f5e66865a7d83289553f', '0x29ace8845df836318bff75f899d1720176f02e91802e6357626d01c48aa4e7c2', '0xce41df02d4247cc2bb7f1dd9c19ae968fd39222b2553e599f2473341143d58ae', '0x06b07a7c6146c316b536f4b3776f8d2907f3c6e7071c88790cb0f565a3f4cb76', '0x30b4d93d394100eaea82a7ede0552e23ebec789990131e569fd67c47f218f9b1', '0xc927f54122b3860f04fd8944e5e639658d9128b1544e61586ffcb1c1696e8566', '0x47331db20bb1b8feb1c8ced088fb1bea0054943d98ec059cb134c5379d7a9a6b', '0x3cd0193979d37f23ea38e493440291fa8710c29416175fcf69efaf512d1a569c', '0x772081350221973d2a5cdfd25cd771e019d046fd5b5e126fc2e982889189c08b', '0x2eb1a25a486694cbf291816376029592ac2ec4568b7573ffe3a82016f2648f87', '0xecdf1acbaea9e711f5ddedcd8057b9018dd72164f8e7a07a42838a062b4c91af', '0xb5b1abac4868f2527c371a5213af010223f70f2896b588859951b42fd2d4fe61', '0xf56d4e3b92f0dfa0f49a8e97018b91e3eb7a31bb4bf7960f81686d00968a65c9', '0x3b6fd78ce6cdfce277e6777513373c7cc12864aa86a6642c3d2c20265fde0185', '0x3503bcc81f726a1e34bd3f786dbfd1a911ef71e431bca099769fb0febc3a2a08', '0x87c45d06564bb21365c51d96be7f7a2f3e20fbfaad9e75a2700a673dc99f372d', '0xda6edce6c14e073c50a99c98ba8026d0944e81b556c70b9f87314b9bbe10a258', '0xe796b8b8f2a676cb4ad5495d097bc14c79de48ef01f209e0785e98593744646c', '0x1967e8ce7e61d611a001727ab7c0ff928f7d23826d6145c83bc9d3142e9ad7c7', '0x22ba6ebf1b61632632b653891156b3976bd01b578ed68110789297ce2f666ea7', '0x4f033d62aa7759933f153739b1edad15a10c70324774e5a0cee3c4eb7e9482d5', '0x399034e9ff31f7cb57845fe19e9a1b7213589bd602593f12d296246d2e15058e'],
    wrong: '0x7ae5a2f4de9642f3598a84577b0f637b0eb8259229b99c6e75bd94faf70f2269', refute: '0xd2852289c2a777ac08c20347e7bab8709ef066f213dabe1b20ae27b7716d8cc8',
    claim: '0x3202bcceeb3e51a03856cc30b2209a9d26a6acf7f4da0070b1986d7f3ea849c7', settle: '0x6ab3e7be875315f701d8a60fc6f3d3fc83579e14ebf665a2c58064e42240576f' },
  { n: 3, note: 'paid by trades only', start: '0xa0364e95606400e18bfb9e4949636c54d22d48495ed5db4ea50d47001bdb83b7',
    // every sale and every payout of the tax: two payments into the vault for each round trip
    royalty: ['0xfe3a192aab5b5deb2cb831616933f744d6a3d065f4cdf9003e26e98fc2bfa20d', '0xb338a9e1249ec1132b15c86dd48cdbf4dc9db7458ca22cd5d3bfa21e1e521590', '0xbb2317f73e27c074e46c7c3152d2a895f90a69b787fdcbeec9ab4f741074d922', '0x9148896d102a4f5f999e1ca066ebf10c2e122f07cf27a273dbb2a8e4b337518d', '0xb7a43868a6de66c0b32dfc005c9b1baa27f889f177684a87195707a23dd5d578', '0x3aa73d56b7d95b6d7dc0db4858025ed62f8b45bb5ab417737055d46040a6b682', '0x29fe89713d8406bacbf523d4978468bb81a36a4b48459ce60c31d6bcb9e20826', '0x0389a69f9469320220600585a02d35a3db4c1004a93ca37501cebf7b2da1ca29', '0x7dab7471062f67f6fbafa2a75ddcaa488ca9a11b538a8daec8a924dc43106207', '0xc69bb70b8668bece5ed22f930958b6ff89b7ca9c29366c3d78eb934f4fa4c10c', '0xa1cc47e4f950f4737d791a929549203d13f1a4739241ad0bf7f9df427d53c605', '0xfbe3b4d00f7d76152b3fdd0c5beb47737f1e88a8af1d56bc616a8d6645ea770f'],
    votes: ['0x2e7f1c72ab8969cbe486838fb62889099c61e09b5fbd4fb01731f34c9b6ddef6', '0x917138bb7ed2f973922dbf39d553ed402fd9aa1e8cdbf2e709412286f673cfd2', '0x6e3f97bfc50ddb6de8af9644c1db7ed29070116f16a9c595685c2f4ccf683782', '0xe0f7fa703fd3a1f034845a8a534c2e32949437b386f1c59d9f0422094b34dad6', '0xf0e6f0cc2889fd354d09dee9daf49278f60465d97c6de8b78ed6eede2890a0dd', '0x057888966145fb0308f5666d18eb8c56df928e52ac9f37f7b9b65b39c9b8a376', '0xb0cf7121cb467470db53751ceabd846accfbaf58df93267271e9dc972da16b54', '0x873bd653836c87349b91a66a75c85126a8535ecf635bf9281102d57cffcdaa7b', '0x02824a58e757fd0a113daa94c85c6a9726681e89810b654b92b06a53598eac32', '0x72287cf55f6f4e39f32c91dc07f8a5c3fe82f923e87bc7554cbb5d9253c5967b', '0x7f9adab29ccb67d1f3a572d771c688f8d19ff04c2a0b9a5bc509be7e570e03a8', '0x99d5e85b0e74f2b221275a89da404d218890be8f979f6a4fe38aa89af4f1733f', '0x68824750586eff2db2149f008e027c50a036596c55793c5a9c193eb0a31bd8e3', '0xadf273397f3770199c7349e1ba43a925d78c7aff0aeb329456f5b144bc2f5370', '0xae4f559e7e8a6bd3568497c32eec4c9d3df26cb564cb48887528ef02ba2109f4', '0xd3843228a901a5b612a51d55ee1e92584c6f4e35cbd60319ac20d380123e9335', '0x5b66b05ae261e7fa95b2353d1f4072dd20cf4cf1b160f7fd5dbe65f185fcdcb7', '0x5b47815486e9672302331932aa8bd33db3a877ce0fc5a69e460fd9ff54ba90e5', '0x78cb12c4b89a40c5cef17b2c49ead00f3cfbba214dc6cf6068829e27e1bc2282', '0x9e94c5fbc5f8f120fef2940dfbfa3e87f22af99954d8404b26f8cfe8b498c95d', '0xfc9628a6728265a733e87335d92517b939e81e53d48e210819bc54fd71f6664e', '0x8b98125b47ea533a34325d1975e6f0f20861637fbd768f6550e4f01dadc156be', '0x49f83aba376eeb12a4b119209ac2eb29205b3041080ca89247db187ca04108c1', '0x54899bf1995350778dc065acbdcfefbdfa869e8f783d3790d059d3bfd7eb69b9', '0xa60eb8c20a2f9a7f73c70c1b33ad2dbf769ebd5fb7a50722b02703a5745c865b', '0x0228b7585a8c1d922a60a9dd30338811babe53082377f115f4a5c29e0d646950', '0xedfb0752ae009f1a19bf6e927d4a8488c4c44aae40bd3f1d49da00199a1cae06', '0x43f6689d919e8b3abe0f8d32ad7dbd3fbf47a033c91e862f54b1c373dca9e68c', '0x67b8a4ee157ebe1da5a591239e9ad2443d791d3f4181d5e10309ce7a4629c7c8', '0x9b1e12b686f20972743bfa1945f871d737b21e81920ce3ae603a59a989ea2ba7', '0xa5a001402a90666a0a45d6792694fb55280a4853c0b40da70001fdd4e591b678', '0x0a22177c8bef647b6d96807ebb95a4b20edf4d4d64c8469daff42630963f250e'],
    claim: '0x3312866d3edf698530f3fd285ef12d89a19945a47785e9639700b0496028d64a', settle: '0x4d51bdfa0e67de1409c8afc6efe291224c0439dd40e42d1786965d7c60ef0213' },
  ],
}, {
  name: 'The first vault', template: '0xB7490a2736ec68407c93069B8c255104179e86AD', token: '0xE81b3cF8D7B06EA15d7B00DeFc44b2329853f7D0', vault: '0x67D241f7BF8Dd8d24a5ca22bA0565323Fc0C2C79',
  launch: '0xe513285acbac806db05f0d60e6ca6ac2712d564f52f5b81e92a83bdb83a54254', rounds: [
  { n: 1, start: '0x406d37507d681ee9c1bc00e4444e05a7e2daec53e15b7ba7155bf170604b1863',
    votes: ['0xcadd25a54b37ae79c5318d2d21912192e4ab4122e00c6553e4230e0048b273b1', '0x3aff3f0bb999031ad30d3ac9ebb6919e4f722afaafb33ab986f63159bd3c5601', '0x47ce6cc29ed9d55ba1f13c9ab61eb40dbedd1a748bfdcbd9ee472409ce931c6f'],
    claim: '0x287063da1fc4b56e56c9e25b27fdbbade6083d1ab90ad96794a982512d808906', settle: '0xd7f0224e073851e1ffd2cec326e3f978624ef2b6dfafc0ba7514df7c8fdf5602',
    burn: '0x160ca81c671bbd8fede888b0096d5656d12b37ac37786be39ca4bb2993a99373' },
  { n: 2, start: '0x9dec831d600efe9ae3fe9907055e98ee8fab53e762807b9f3303a56164bc03e1',
    votes: ['0x655d3379099d805be481eef48339f5670360b8bf5e377b9e10054077be8f3a40', '0x838f124c9a0b54333bfb6c36b89284b481c21bf4aa190401a532c083ce064682', '0x48ba54c26fd78506c90f058589c7c2600d43f198e855fa9bd632f3db10a27e3a'],
    wrong: '0x35d1aa4e776cab7632a5c7092f0e450038edb2e2339a1abd73cb7a7d45518965', refute: '0xa76f1ec8d1f5cdbc6faea2cc9be116190e520e1553da008504f67eca3f55c56d',
    claim: '0x5eae9fffebde8e716a74670d740daa2a9bc5a4f4622a52b9f6efd16c781d010d', settle: '0xa19a0ca10c900bf4bf2ae935b24d6a6b5f5650e2a667613a58682ba826a952df',
    burn: '0xd630be74412a1ede713f732e57cb72d9868b56f225fb9aa21a40b463b9a4fe81' },
  { n: 3, note: 'paid by trades only', start: '0x50208f8aa214a80f2ab39bc01c1f91e53929ec4dfb81a0ea0899e1ec29d5db57',
    // every sale and every payout of the tax: two payments into the vault for each round trip
    royalty: ['0xba9aab81b7aec8d4dae53be11becf12dec8fcbb0e4ec3e19842adcf412275ec2', '0x7ae1ca5cf66a3f8c6e3f45893689a5ae42e08d1356fe792f5174ba72920f63d6', '0x6f32615e40564b74fed6ff79ff69e323e96bb3d12aae608efce0009b8d23789e', '0x9ecd18bab3ce4d448847695d9e6a45748f2c8c11278c15467061935661e86fdd', '0x637b02c1a7f9106c80c355361b2c74339e780e1d6b04c6e3de3b87ada8f07576', '0xbf357f0d2e670148d00ff2c3d5331592372a3bc6eda749bc975080f76e08feb3', '0xe4b78840ed674ca5e6f038f24cbbd5059ffe7b3523f0db0b017dd46b203db022', '0x9ac7774c3b409f856dc186598b8f6f3e51c310960504c634d2fa21fced1601ba', '0x259db2afe091759fea766ab435cca0c9a395a70d4c15f761e676df3a83712453', '0x41448a2a67c9e13d1d6a60eb2e36a7abb275662359c39d74a10aede755e9c149', '0x08c8d92f96a0a764eea7c3e11d5b692d2b6701f41ecd9f80def309c0fe6c736e', '0x19330f2c8d1b99442042ae63d49c90237c36e1f5e54b2fea2ff66b95c0f6138c'],
    votes: ['0x8a036ffcde5b69c4aaa3b6fce53b1f1fd609c428071d4f03f72c77ffd889b60d', '0x7b7e8d793c30174a031ba2018694f9626e28e8fe71ad259b7f9e8ec577dc81f4', '0xab9ea807a540a19f56e24020690d1020592d6fe71b55be03f082387e73512ffa'],
    claim: '0x9e8c2bace93e7bfab3c3a96f5a5232437719419b392a3418c5edda3939d6be62', settle: '0x3561f5afd6516d42b232e8fdbadb6bf07381c07c05c625cb35f62aa41a85dc73' },
] }];
const events = new Interface([
  'event Received(address indexed sender, uint256 amount)',
  'event RoundStarted(uint256 indexed n, uint64 drandRound, uint256 freezeAt, uint256 closeAt)',
  'event Voted(uint256 indexed n, uint256 indexed index, uint256 nullifier, uint256[4] u, uint8 c)',
  'event Claimed(uint256 indexed n, address indexed by, uint256[4] count, bytes32[] options)',
  'event Refuted(uint256 indexed n, uint256 indexed index, uint8 option, address indexed by)',
  'event Settled(uint256 indexed n, uint8 option, uint256 amount, bool done)',
  'event Burned(uint256 spent, uint256 minOut)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event ManualHolderRewardsFunded(address indexed sender, uint256 amount)',
]);

const request = new FetchRequest(process.env.RPC ?? 'https://bsc-testnet-rpc.publicnode.com');
request.timeout = 20_000;
const provider = new JsonRpcProvider(request, 97, { staticNetwork: true });
let bad = 0;
const check = (what, ok) => { console.log(ok ? 'ok   ' : 'WRONG', what); if (!ok) bad++; };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
async function found(hash, name, from) {
  const receipt = await provider.getTransactionReceipt(hash);
  if (!receipt) throw new Error(`the node does not know ${hash}; try another one with RPC=...`);
  const all = receipt.logs.filter((log) => same(log.address, from)).map((log) => events.parseLog(log)).filter((event) => event?.name === name);
  return { receipt, all, event: all[0]?.args };
}

for (const { name, template, token, vault, launch, rounds } of VAULTS) {
  console.log(name);
  const code = await provider.getCode(vault);
  check('is a clone that runs the template and nothing else', same(code, `0x363d3d373d3d3d363d73${template.slice(2)}5af43d82803e903d91602b57fd5bf3`));
  const sourcify = await fetch(`https://sourcify.dev/server/v2/contract/97/${template}`).then((r) => r.json()).catch(() => null);
  if (sourcify) check("the template's source is verified by Sourcify", /match/.test(sourcify.match ?? ''));
  else console.log('skip  Sourcify does not answer');
  const founder = await new Contract(token, ['function founder() view returns (address)'], provider).founder();
  const forward = new Contract(founder, ['function clonedVault() view returns (address)', 'function template() view returns (address)'], provider);
  check("the token pays its founder share to OpenFour's ForwardVault, and that is bound to this vault", same(await forward.clonedVault(), vault) && same(await forward.template(), template));
  const first = await found(launch, 'Received', vault);
  check(`the first royalty came from there when the token reached the pool: ${formatEther(first.event?.amount ?? 0)} BNB`, same(first.event?.sender, founder));

  let kept = 0n; // a pot that the last vote left where it was
  for (const round of rounds) {
    console.log(`Round ${round.n}${round.note ? `, ${round.note}` : ''}`);
    const { event: start } = await found(round.start, 'RoundStarted', vault);
    const signature = await fetchSignature(start.drandRound);
    check(`drand gives the key of its round ${start.drandRound}, and its public key confirms it`, isBeacon(start.drandRound, signature));
    const choices = [], senders = new Set();
    let early = true;
    for (const hash of round.votes) {
      const { receipt, event } = await found(hash, 'Voted', vault);
      senders.add(receipt.from);
      early &&= (await provider.getBlock(receipt.blockNumber)).timestamp <= Number(start.closeAt);
      const ctx = context({ chainId: 97, vault, n: round.n, nullifier: event.nullifier });
      choices[Number(event.index)] = read({ u: [...event.u], c: Number(event.c) }, signature, ctx);
    }
    check(`${choices.length} ballots were on the chain before voting closed, all sent from one address, so the sender says nothing about the seat`, early && senders.size === 1 && choices.length === round.votes.length);
    const count = [0, 1, 2, 3].map((o) => choices.filter((x) => x === o).length), text = (c) => c.map((x, i) => `${x} ${NAMES[i]}`).join(', ');
    if (round.wrong) {
      const wrong = await found(round.wrong, 'Claimed', vault), { event: refuted, receipt } = await found(round.refute, 'Refuted', vault);
      check(`a wrong count was claimed: ${text(wrong.event.count.map(Number))}`, String(wrong.event.count) !== String(count));
      check(`the vault opened ballot ${Number(refuted.index) + 1} itself (${Number(receipt.gasUsed).toLocaleString('en')} gas) and read what we read: ${NAMES[Number(refuted.option)]}`, choices[Number(refuted.index)] === Number(refuted.option));
    }
    const claim = await found(round.claim, 'Claimed', vault);
    check(`we open the ballots ourselves and count the same as the chain: ${text(count)}`, String(claim.event.count) === String(count));
    if (round.royalty) {
      let sum = 0n, clean = true;
      for (const hash of round.royalty) for (const e of (await found(hash, 'Received', vault)).all) { sum += e.args.amount; clean &&= same(e.args.sender, founder); }
      const { event: paid } = await found(round.settle, 'Settled', vault);
      if (Number(paid.option) === 0) kept = sum;
      check(`the trades on PancakeSwap paid ${formatEther(sum)} BNB of tax into the pot, sent by ForwardVault${kept ? '' : '; that is the whole pot, nobody added anything'}`, clean && (kept > 0n || sum === paid.amount));
    }
    const settled = await found(round.settle, 'Settled', vault);
    check(`the option with the most ballots won: ${NAMES[Number(settled.event.option)]}, ${formatEther(settled.event.amount)} BNB`, count[Number(settled.event.option)] === Math.max(...count) && count.filter((x) => x === Math.max(...count)).length === 1);
    if (kept && !round.royalty) { check('that is all of the pot which the vote before had kept, and nothing else', settled.event.amount === kept); kept = 0n; }
    if (Number(settled.event.option) === 2) {
      const { event: shared } = await found(round.settle, 'ManualHolderRewardsFunded', token);
      check('the token took it and shares it out among its holders', same(shared?.sender, vault) && shared.amount === settled.event.amount);
    }
    if (!round.burn) continue;
    const burn = await found(round.burn, 'Burned', vault), gone = (await found(round.burn, 'Transfer', token)).all.filter((e) => same(e.args.to, DEAD)).reduce((sum, e) => sum + e.args.value, 0n);
    check(`a first slice of ${formatEther(burn.event?.spent ?? 0)} BNB bought ${Math.round(Number(formatEther(gone))).toLocaleString('en')} tokens, and they are burned`, gone > 0n);
  }
}
provider.destroy();
console.log(bad ? `${bad} checks FAILED` : 'Everything is as we say. The voters in these rounds were ours.');
process.exitCode = bad ? 1 : 0;

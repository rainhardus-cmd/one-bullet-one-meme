// One whole match on BNB testnet, sent by a person's own wallet. The page holds no wallet key.
import { BrowserProvider, Contract, ContractFactory, JsonRpcProvider, Wallet, ZeroHash, formatEther, getAddress, getCreateAddress } from 'ethers';
import { ENGINE_ABI, KNOWN_WRAPPERS, STATE, matchContexts, publishable, roundAtOrAfter, roundTime, sealMatch, submitArgs, verify } from '../lib-js/index.js';
import { engineCode, rulesCode } from 'contract-code';

const CHAIN = 97n;
const RPC = 'https://bsc-testnet-rpc.publicnode.com';
// the trial contracts recorded in testnet/README.md; anyone may open a match on them
const LIVE = { engine: '0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2', rules: '0x6B929286a6CeE05aBDc5f2feC71386d8452400f6' };
const EXPLORER = 'https://testnet.bscscan.com';
const GAS_CAP = 3_000_000_000n;
const SEAL_TIME = 300; // seconds to send the envelopes
const DRAW_TO_OPEN = 600; // from the last envelope to the drand round that opens them
const FANS = 12; // simulated players, six a side
const KEY = 'seal-draw-trial-97';

const $ = id => document.getElementById(id);
const read = new JsonRpcProvider(RPC, 97, { staticNetwork: true, batchMaxCount: 5 });
const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
const save = patch => { Object.assign(saved, patch); localStorage.setItem(KEY, JSON.stringify(saved)); };
const engineAt = runner => new Contract(saved.engine, ENGINE_ABI, runner);
const clock = async () => (await read.getBlock('latest')).timestamp;
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = seconds => `${Math.max(0, Math.floor(seconds / 60))}:${String(Math.max(0, Math.floor(seconds % 60))).padStart(2, '0')}`;
if (!saved.engine && !saved.engineTx && !saved.own) save(LIVE);
let signer;
let busy = false;
let skew = null; // chain time minus this computer's time; unknown until the first block is read
const now = () => Math.floor(Date.now() / 1000) + skew;

function say(text, bad = false) { $('message').textContent = text; $('message').className = bad ? 'bad' : ''; }
const plain = err => {
  if (err.code === 'ACTION_REJECTED' || err.info?.error?.code === 4001) return 'You cancelled it in the wallet. Nothing was sent. Press the button to try again.';
  if (err.code === 'INSUFFICIENT_FUNDS') return 'This wallet needs a little more tBNB.';
  return err.shortMessage ?? err.message;
};

/** Send, remember the hash before waiting, and continue from it after a reload. */
async function send(name, make) {
  if (!saved[name]) {
    const network = await new BrowserProvider(window.ethereum).getNetwork();
    if (network.chainId !== CHAIN) throw new Error('Switch the wallet to BNB Smart Chain Testnet first.');
    const tx = await make();
    save({ [name]: tx.hash, [`${name}From`]: { from: tx.from, nonce: tx.nonce } });
  }
  say('Sent. Waiting for the chain...');
  const hash = saved[name];
  const { from, nonce } = saved[`${name}From`];
  const forget = () => save({ [name]: undefined, [`${name}From`]: undefined });
  for (let i = 0, gone = 0; i < 90; i++) {
    const receipt = await read.getTransactionReceipt(hash);
    if (receipt?.status === 1) return receipt;
    if (receipt) { forget(); throw new Error(`The chain refused it (${hash}). Press the button to try again.`); }
    // sped up or cancelled in the wallet: another transaction took its place
    gone = await read.getTransactionCount(from, 'latest') > nonce ? gone + 1 : 0;
    if (gone > 4) { forget(); return null; }
    await pause(1500);
  }
  throw new Error('Not on the chain yet. Press the button to keep waiting.');
}
const REPLACED = 'It was sped up or cancelled in the wallet. Press the button to continue.';

async function deployed(name, code, args) {
  const sender = saved[`${name}TxFrom`];
  const receipt = await send(`${name}Tx`, async () => new ContractFactory(code.abi, code.bytecode, signer).deploy(...args).then(c => c.deploymentTransaction()));
  const address = receipt?.contractAddress ?? (sender && getCreateAddress(sender));
  if (!address || await read.getCode(address) === '0x') throw new Error(REPLACED);
  save({ [name]: getAddress(address) });
}

async function connect() {
  if (!window.ethereum) throw new Error('Open this page in a browser with a wallet, such as Chrome with MetaMask.');
  const wallet = new BrowserProvider(window.ethereum, 'any');
  await wallet.send('eth_requestAccounts', []);
  if ((await wallet.getNetwork()).chainId !== CHAIN) {
    const params = [{ chainId: '0x61' }];
    await wallet.send('wallet_switchEthereumChain', params).catch(err => {
      if ((err.error?.code ?? err.info?.error?.code) !== 4902) throw err;
      return wallet.send('wallet_addEthereumChain', [{ ...params[0], chainName: 'BNB Smart Chain Testnet', rpcUrls: [RPC],
        nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 }, blockExplorerUrls: [EXPLORER] }]);
    });
  }
  signer = await wallet.getSigner();
  const have = await read.getBalance(signer.address);
  const need = saved.match ? 300_000_000_000_000n : 4_000_000_000_000_000n;
  if (have < need) { const a = signer.address; signer = undefined; throw new Error(`Wallet ${a} has ${formatEther(have)} tBNB. Please choose one with at least ${formatEther(need)}.`); }
}

async function open() {
  await refreshClock();
  const receipt = await send('openTx', async () => {
    const closeAt = now() + SEAL_TIME;
    const window = { openAt: now() - 60, closeAt, drandRound: roundAtOrAfter(closeAt + DRAW_TO_OPEN) };
    const wrapper = new Contract(KNOWN_WRAPPERS[97], ['function estimateRequestPriceNative(uint32,uint32,uint256) view returns (uint256)'], read);
    const value = await wrapper.estimateRequestPriceNative(100_000, 1, GAS_CAP) * 12n / 10n;
    return engineAt(signer).openMatch(saved.rules, ZeroHash, GAS_CAP, [window, window, window], { value });
  });
  if (!receipt) throw new Error(REPLACED);
  const log = receipt.logs.map(l => engineAt(read).interface.parseLog(l)).find(l => l?.name === 'MatchOpened');
  const match = Number(log.args.matchId);
  const { firstRound } = await engineAt(read).getMatch(match);
  const round = await engineAt(read).getRound(firstRound);
  save({ match, first: Number(firstRound), closeAt: Number(round.closeAt), opensAt: roundTime(Number(round.drandRound)),
    drawBy: Number(await engineAt(read).drawDeadline(firstRound)), answerBy: Number(await engineAt(read).answerDeadline(firstRound)) });
}

/** What the chain says about the match. It wins over anything remembered here. */
async function look() {
  await refreshClock();
  if (!saved.match) return;
  const round = await engineAt(read).getRound(saved.first);
  const state = STATE[Number(round.state)];
  save({ state, sealed: saved.sealed || round.counts > 0n, drawn: saved.drawn || state === 'Requested' || state === 'Drawn' });
  if (state === 'Void' && !saved.verdict) save({ verdict: 'VOID' });
}

async function seal() {
  await send('sealTx', async () => {
    say('Sealing 36 envelopes in your browser...');
    const contexts = await matchContexts({ provider: read, engine: saved.engine, matchId: saved.match });
    const sealed = [];
    for (let i = 0; i < FANS; i++) {
      // fans made up by this page: a fresh key each, dropped when the page closes
      const options = contexts.map(() => crypto.getRandomValues(new Uint8Array(1))[0] % 6);
      sealed.push(...await sealMatch({ contexts, signer: Wallet.createRandom(), side: i % 2, options }));
    }
    say('Confirm in your wallet.');
    return engineAt(signer).submitMany(...submitArgs(sealed)); // 36 envelopes fit in one transaction
  });
  await look();
  if (!saved.sealed) throw new Error(REPLACED);
}

async function draw() {
  await send('drawTx', async () => {
    const { gasPrice } = await read.getFeeData();
    const price = gasPrice > GAS_CAP ? GAS_CAP : gasPrice;
    return engineAt(signer).draw(saved.first, { gasPrice: price, gasLimit: 500_000n, type: 0 });
  });
  await look();
  if (!saved.drawn) throw new Error(REPLACED);
}

async function refund() {
  await send('refundTx', async () => engineAt(signer).refund(saved.match));
  if ((await engineAt(read).getMatch(saved.match)).balance > 0n) throw new Error(REPLACED);
  save({ refunded: true });
}

/** Public rule: no number asked for or received in time means no result. Then the budget can be taken back. */
async function closeMatch() {
  await send('voidTx', async () => engineAt(signer).voidRound(saved.first));
  await look();
  if (saved.verdict !== 'VOID') throw new Error(REPLACED);
  showResult();
}
const late = () => skew !== null && !!saved.match && !saved.verdict && ((saved.state !== 'Requested' && saved.state !== 'Drawn' && now() >= saved.drawBy)
  || (saved.state === 'Requested' && now() >= saved.answerBy));

const STEPS = [
  { title: 'Connect your wallet', text: 'Pick the test wallet. The page switches it to BNB testnet.', label: 'Connect', run: connect, done: () => !!signer },
  { title: 'Put the engine on the chain', text: 'The contract that takes envelopes and asks for the number. Already there, unless you want your own copy.', label: 'Deploy engine', run: () => deployed('engine', engineCode, [KNOWN_WRAPPERS[97]]), done: () => saved.engine },
  { title: 'Put the duel rules on the chain', text: 'The fixed rules that turn a number into a duel.', label: 'Deploy rules', run: () => deployed('rules', rulesCode, []), done: () => saved.rules },
  { title: 'Open a match', text: 'Three rounds, one draw. This starts the clock: 5 minutes to send the envelopes.', label: 'Open match', run: open, done: () => saved.match },
  { title: 'Send the sealed picks', text: 'Your browser seals 36 picks of 12 simulated fans. Nobody can read them yet, not even you.', label: 'Seal and send', run: seal, done: () => saved.sealed || saved.verdict, wait: () => now() >= saved.closeAt ? 'late' : 0 },
  { title: 'Ask for the random number', text: 'Chainlink sends one number for all three rounds. Press within 8 minutes after the picks close.', label: 'Draw', run: draw, done: () => saved.drawn || saved.verdict, wait: () => now() >= saved.drawBy ? 'late' : saved.closeAt + 3 - now() },
  { title: 'Open the envelopes and check', text: 'Happens by itself. The seals open at the time fixed in step 4.', run: null, done: () => saved.verdict },
  { title: 'Take back the unused test BNB', text: 'Optional. It returns what the draw did not use.', label: 'Refund', run: refund, done: () => saved.refunded },
];

function render() {
  const current = STEPS.findIndex(s => !s.done());
  STEPS.forEach((step, i) => {
    const li = $('steps').children[i];
    li.className = i === current ? 'now' : step.done() ? 'done' : '';
    if (i === current) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    li.querySelector('.n').textContent = step.done() ? '✓' : i + 1;
    const button = li.querySelector('button');
    const text = li.querySelector('p');
    let words = step.text;
    if (button) { button.disabled = busy || (i > 0 && skew === null); button.textContent = step.label; }
    if (i === current && signer && step.wait) {
      const wait = step.wait();
      if (wait === 'late') { words = 'The time for this step is over, so this match gets no result. That is the rule.'; button.disabled = true; }
      else if (wait > 0) { button.disabled = true; words += ` Opens in ${until(wait)}.`; }
      else words += ` ${until((i === 4 ? saved.closeAt : saved.drawBy) - now())} left.`;
    }
    if (i === current && i === 6 && now() < saved.opensAt) words += ` Opens in ${until(saved.opensAt - now())}. You can leave this page open and do something else.`;
    if (text.textContent !== words) text.textContent = words;
  });
  $('close').hidden = !late() || !signer;
  $('close').disabled = busy;
  $('own').hidden = saved.engine !== LIVE.engine || !!saved.match || !!saved.openTx || busy;
  $('again').hidden = !saved.match || busy;
  const { engine, rules, match, first, engineTx, rulesTx, openTx, sealTx, drawTx, voidTx, refundTx, verdict, report } = saved;
  $('record').value = JSON.stringify({ chain: 97, engine, rules, match, firstRound: first, engineTx, rulesTx, openTx, sealTx, drawTx, voidTx, refundTx, verdict, report, earlier: saved.earlier }, null, 1);
}

async function refreshClock() { skew = await clock() - Math.floor(Date.now() / 1000); }

let checking = false;
async function check() {
  if (checking || saved.verdict || !saved.drawn || skew === null || late() || now() < saved.opensAt + 3) return;
  checking = true;
  try {
    await look();
    if (saved.verdict || late()) return;
    say('Opening the envelopes and working out the result again...');
    const report = await verify({ provider: read, chainId: CHAIN, engine: saved.engine, matchId: saved.match, expectRules: saved.rules, now: now() });
    if (report.verdict === 'NOT READY') { say(`Not ready yet: ${report.reason}`); await pause(5000); return; }
    save({ verdict: report.verdict, reason: report.reason, report: publishable(report) });
    showResult();
    say(report.verdict === 'OK' ? 'Done. The match is real and it checks out.' : 'The check found a problem.', report.verdict !== 'OK');
  } catch (err) { say(`Could not check yet: ${plain(err)} Trying again.`, true); await pause(6000); } finally { checking = false; }
}

function showResult() {
  const box = $('result');
  if (!saved.verdict) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  box.className = saved.verdict === 'OK' ? '' : 'bad';
  box.replaceChildren();
  const add = (tag, text, parent = box) => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
  add('h2', saved.verdict === 'OK' ? 'Everything matches.' : saved.verdict === 'VOID' ? 'Void: no result. A match that misses its times is never drawn again.' : `${saved.verdict}${saved.reason ? `: ${saved.reason}` : ''}`);
  if (saved.verdict === 'VOID') return;
  const table = add('table', '');
  const head = add('tr', '', table);
  for (const t of ['Round', 'Picks opened', 'Left HP', 'Right HP']) add('th', t, head);
  for (const [i, r] of (saved.report?.rounds ?? []).entries()) {
    const row = add('tr', '', table);
    const hp = r.detail?.steps?.at(-1)?.hp;
    for (const t of [i + 1, r.envelopes?.length ?? 0, hp?.left ?? '-', hp?.right ?? '-']) add('td', String(t), row);
  }
  const p = add('p', '');
  const link = add('a', 'See the engine on BscScan', p);
  link.href = `${EXPLORER}/address/${saved.engine}`; link.target = '_blank'; link.rel = 'noopener noreferrer';
}

async function act(run, connecting = false) {
  if (busy) return;
  busy = true; render();
  say(connecting ? 'Choose the wallet and confirm.' : 'Confirm in your wallet.');
  try {
    await run();
    const next = STEPS.findIndex(s => !s.done());
    say(next < 0 ? 'All done.' : next === 6 ? 'Good. Now wait for the seals to open.' : `Good. Next: ${STEPS[next].title.toLowerCase()}.`);
  } catch (err) { console.warn(err); say(plain(err), true); }
  busy = false; render();
}
$('own').onclick = () => { save({ engine: undefined, rules: undefined, own: true }); say('Step 2 now deploys your own copy.'); render(); };
$('close').onclick = () => act(closeMatch);

for (const [i, step] of STEPS.entries()) {
  const li = document.createElement('li');
  li.innerHTML = '<span class="n"></span><div><h2></h2><p></p></div>';
  li.querySelector('h2').textContent = step.title;
  if (step.run) {
    const button = document.createElement('button');
    button.onclick = () => act(step.run, i === 0);
    li.lastChild.append(button);
  }
  $('steps').append(li);
}
$('again').onclick = () => {
  const { engine, rules, engineTx, rulesTx, engineTxFrom, rulesTxFrom, match, earlier = [] } = saved;
  if (!saved.verdict && !confirm('Start another match? This one stays on the chain without a result here.')) return;
  localStorage.setItem(KEY, JSON.stringify({ engine, rules, own: saved.own, engineTx, rulesTx, engineTxFrom, rulesTxFrom, earlier: [...earlier, { match, verdict: saved.verdict ?? null, drawTx: saved.drawTx }] }));
  location.reload();
};
window.ethereum?.on?.('accountsChanged', () => { signer = undefined; render(); });
window.ethereum?.on?.('chainChanged', () => { signer = undefined; render(); });

render(); showResult();
try { await look(); showResult(); say('Ready. Start with step 1.'); } catch { say('Cannot reach BNB testnet yet. Trying again.', true); }
setInterval(() => { render(); check(); }, 1000);
setInterval(() => { if (!busy && !checking) look().then(showResult, () => {}); }, 15_000);

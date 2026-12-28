// One SealedRoyalty round on BNB testnet, sent by a person's own wallet. The page holds no wallet key.
// What is done is read from the chain, so the page can be closed and opened again at any point.
import { AbiCoder, BrowserProvider, Contract, ContractFactory, JsonRpcProvider, ZeroAddress, concat, formatEther, getAddress, getCreateAddress, isAddress, parseEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { KNOWN_WRAPPERS } from '../../../engine/lib-js/verify.js';
import { fetchBeacon } from '../../../engine/lib-js/drand.js';
import { sealEnvelope } from '../../../engine/lib-js/envelope.js';
import { sigmaFor } from '../../scripts/open.js';
import { CHAIN, ENGINE, EXPLORER, POT, ROUTER, RPC, TOKEN_ABI, VAULT_ABI, checkContracts, checkTrial, eventsOf, setupOf, stateOf } from './shared.js';
import code from 'contract-code';

const COMMUNITY = 3; // the option that pays without a pool
const KEY = 'sealed-royalty-trial-97';

const $ = id => document.getElementById(id);
const read = new JsonRpcProvider(RPC, CHAIN, { staticNetwork: true, batchMaxCount: 5 });
let saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
const save = patch => { Object.assign(saved, patch); localStorage.setItem(KEY, JSON.stringify(saved)); };
// a link to a trial (#setup=0x...) opens it in any browser, so anybody can open and settle it
const linked = /^#setup=(0x[0-9a-fA-F]{64})$/.exec(location.hash)?.[1].toLowerCase();
if (linked && linked !== saved.setupTx) { saved = { earlier: [...saved.earlier ?? [], ...saved.setupTx ? [saved.setupTx] : []] }; save({ setupTx: linked }); }

let signer;
let busy = false;
let setup; // contracts of this trial
let state; // where its round stands
let result; // the finished check
let skew = null; // chain time minus this computer's time; unknown until the first block is read
const now = () => Math.floor(Date.now() / 1000) + skew;
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = seconds => `${Math.max(0, Math.floor(seconds / 60))}:${String(Math.max(0, Math.floor(seconds % 60))).padStart(2, '0')}`;
/** A chain time on the person's own clock. */
function local(time) {
  const date = new Date((time - (Math.abs(skew ?? 0) > 120 ? skew : 0)) * 1000);
  const clock = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? clock : `${date.toLocaleDateString()} ${clock}`;
}

function say(text, bad = false) { $('message').textContent = text; $('message').className = bad ? 'bad' : ''; }
const plain = err => {
  if (err.code === 'ACTION_REJECTED' || err.info?.error?.code === 4001) return 'You cancelled it in the wallet. Nothing was sent. Press the button to try again.';
  if (err.code === 'INSUFFICIENT_FUNDS') return 'This wallet needs a little more tBNB.';
  return err.shortMessage ?? err.message;
};
const REPLACED = 'It was sped up or cancelled in the wallet. Press the button to continue.';

/** Send, remember the hash before waiting, and continue from it after a reload. Null: replaced. */
async function send(name, make) {
  if (!saved[name]) {
    const network = await new BrowserProvider(window.ethereum).getNetwork();
    if (network.chainId !== BigInt(CHAIN)) throw new Error('Switch the wallet to BNB Smart Chain Testnet first.');
    const tx = await make();
    save({ [name]: tx.hash, [`${name}From`]: { from: tx.from, nonce: tx.nonce } });
  }
  say('Sent. Waiting for the chain...');
  const hash = saved[name];
  const { from, nonce } = saved[`${name}From`] ?? {};
  const forget = () => save({ [name]: undefined, [`${name}From`]: undefined });
  for (let i = 0, gone = 0; i < 90; i++) {
    const receipt = await read.getTransactionReceipt(hash);
    if (receipt?.status === 1) return receipt;
    if (receipt) { forget(); throw new Error(`The chain refused it (${hash}). Press the button to try again.`); }
    // sped up or cancelled in the wallet: another transaction took its place
    gone = from && await read.getTransactionCount(from, 'latest') > nonce ? gone + 1 : 0;
    if (gone > 4) { save({ [`${name}Gone`]: { from, nonce } }); forget(); return null; }
    await pause(1500);
  }
  // no receipt, the nonce unused, and the node does not know the hash: it was probably dropped
  if (!await read.getTransaction(hash) && confirm('The network no longer knows this transaction. Check your wallet shows nothing pending. Send it again?')) {
    forget();
    throw new Error('Press the button to send it again.');
  }
  throw new Error('Not on the chain yet. Press the button to keep waiting.');
}

async function connect() {
  if (!window.ethereum) throw new Error('Open this page in a browser with a wallet, such as Chrome with MetaMask.');
  const wallet = new BrowserProvider(window.ethereum, 'any');
  await wallet.send('eth_requestAccounts', []);
  if ((await wallet.getNetwork()).chainId !== BigInt(CHAIN)) {
    const params = [{ chainId: '0x61' }];
    await wallet.send('wallet_switchEthereumChain', params).catch(err => {
      if ((err.error?.code ?? err.info?.error?.code) !== 4902) throw err;
      return wallet.send('wallet_addEthereumChain', [{ ...params[0], chainName: 'BNB Smart Chain Testnet', rpcUrls: [RPC],
        nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 }, blockExplorerUrls: [EXPLORER] }]);
    });
  }
  signer = await wallet.getSigner();
  const have = await read.getBalance(signer.address);
  const need = parseEther(saved.setupTx || saved.helperTx ? '0.001' : '0.025');
  if (have < need) { const a = signer.address; signer = undefined; throw new Error(`Wallet ${a} has ${formatEther(have)} tBNB. Please choose one with at least ${formatEther(need)}.`); }
}

function needFounder() {
  if (signer.address !== setup.founder) throw new Error(`Only the wallet that set up this trial can do this step: ${setup.founder}.`);
}
const vaultWith = runner => new Contract(setup.vault, VAULT_ABI, runner);

async function make() {
  // sped up: the same wallet and nonce make the same address. Look for it before ever sending a second one.
  if (!saved.setupTx && !saved.helperTx) await findReplaced();
  if (!saved.setupTx) {
    const typed = $('community').value.trim();
    if (typed && !isAddress(typed)) throw new Error('That is not an address. Leave the box empty to use your own.');
    const community = typed ? getAddress(typed) : signer.address;
    const there = await read.getCode(community);
    // 0xef0100: an ordinary wallet that delegates to a smart account
    if (community === ZeroAddress || (there !== '0x' && !there.startsWith('0xef0100'))) throw new Error('Use a wallet address, not a contract.');
    save({ community: typed ? community : undefined, helperBlock: saved.helperBlock ?? await read.getBlockNumber() });
    const args = AbiCoder.defaultAbiCoder().encode(['address', 'address'], [ENGINE, ROUTER]);
    const receipt = await send('helperTx', () => new ContractFactory(code.setup.abi, code.setup.bytecode, signer)
      .deploy(concat([code.template.bytecode, args]), community, { value: POT }).then(c => c.deploymentTransaction()));
    if (receipt) save({ setupTx: saved.helperTx });
    else if (!await findReplaced()) throw new Error(REPLACED);
  }
  location.hash = `setup=${saved.setupTx}`;
}

/** After "speed up": find the transaction that did create the helper, since the block it was first sent in. */
async function findReplaced() {
  if (!saved.helperTxGone) return false;
  const helper = getCreateAddress(saved.helperTxGone);
  if (await read.getCode(helper) === '0x') return false; // cancelled
  const last = await read.getBlockNumber();
  for (let from = saved.helperBlock; from <= last; from += 5000) {
    const [log] = await read.getLogs({ address: helper, fromBlock: from, toBlock: Math.min(from + 4999, last) });
    if (log) { save({ setupTx: log.transactionHash }); return true; }
  }
  throw new Error('Your setup is on the chain but the node did not return it yet. Press the button again.');
}

/**
 * Wait until the chain shows what a step was for. A public node can be a block behind right after a
 * receipt, so a mined transaction is never sent again for that. No receipt: it was replaced.
 */
async function shows(receipt, ok) {
  for (let i = 0; i < (receipt ? 30 : 4); i++) {
    await look();
    if (ok()) return;
    await pause(1000);
  }
  throw new Error(receipt ? 'It is on the chain, but the node does not show the result yet. Press the button again.' : REPLACED);
}

async function start() {
  const receipt = await send('startTx', async () => {
    const wrapper = new Contract(KNOWN_WRAPPERS[CHAIN], ['function estimateRequestPriceNative(uint32,uint32,uint256) view returns (uint256)'], read);
    const value = await wrapper.estimateRequestPriceNative(100_000, 1, 5_000_000_000n) * 11n / 10n;
    return vaultWith(signer).startRound({ value });
  });
  await shows(receipt, () => state.started);
}

async function approve() {
  needFounder();
  const receipt = await send('approveTx', () => new Contract(setup.token, TOKEN_ABI, signer).approve(setup.vault, state.balance));
  // a wallet lets a person lower the amount: then it has to be sent again
  await shows(receipt, () => state.voted || state.allowance >= state.balance).catch(err => { save({ approveTx: undefined }); throw err; });
}

async function vote() {
  needFounder();
  const receipt = await send('voteTx', async () => {
    let envelope = saved.envelope;
    if (envelope?.roundId !== state.engineRound || envelope?.voter !== signer.address) {
      say('Sealing your vote. Sign the message in your wallet (it costs nothing).');
      const context = { chainId: CHAIN, engine: ENGINE, matchId: state.matchId, roundId: state.engineRound, index: 1, drandRound: state.drandRound };
      const sealed = await sealEnvelope({ context, signer, side: 0, option: COMMUNITY });
      envelope = { roundId: state.engineRound, voter: sealed.voter, ciphertext: '0x' + [...sealed.ciphertext].map(b => b.toString(16).padStart(2, '0')).join(''), signature: sealed.signature };
      save({ envelope }); // a reload or a cancelled transaction does not ask for the signature again
    }
    say('Now confirm the vote transaction.');
    return vaultWith(signer).vote(envelope.ciphertext, state.locked > 0n ? 0n : state.balance, envelope.signature);
  });
  await shows(receipt, () => state.voted);
}

async function open() {
  const receipt = await send('openTx', async () => {
    say('Fetching the drand signature...');
    const signature = await fetchBeacon(state.drandRound);
    const voted = (await eventsOf(read, setup)).Voted?.find(e => e.args.voter === setup.founder);
    const { ciphertext } = voted.args;
    say('Confirm in your wallet.');
    return vaultWith(signer).open(1, setup.founder, ciphertext, sigmaFor(signature, ciphertext));
  });
  await shows(receipt, () => state.opened);
}

async function settle() {
  await shows(await send('settleTx', () => vaultWith(signer).settle()), () => state.settled);
}

async function unlock() {
  needFounder();
  await shows(await send('unlockTx', () => vaultWith(signer).unlock()), () => state.locked === 0n);
}

const stillLocked = () => state?.locked > 0n && now() < state.lockedUntil;
const votingOver = () => state?.started && !state.voted && now() >= state.closeAt;
const openingOver = () => state?.started && state.voted && !state.opened && now() >= state.openUntil;

const STEPS = [
  { title: 'Connect your wallet', text: 'Pick the test wallet. The page switches it to BNB testnet.', label: 'Connect', run: connect, done: () => !!signer },
  { title: 'Set up the trial', text: 'One transaction puts on the chain: SealedRoyalty, a stand-in token for you, the vault for it, and 0.01 tBNB as the pot. Below: who receives the pot (empty means you).', label: 'Set up', run: make, done: () => !!setup },
  { title: 'Start the round', text: 'This starts the clock: 10 minutes to vote. It also pays for a random number (about 0.002 tBNB), which this trial does not need to use.', label: 'Start round', run: start, done: () => state?.started },
  { title: 'Approve your tokens', text: 'Lets the vault lock your stand-in tokens. They are your voting weight.', label: 'Approve', run: approve, done: () => state?.voted || (state?.started && (state.allowance >= state.balance && state.balance > 0n || state.locked > 0n)), wait: () => votingOver() ? 'late' : 0 },
  { title: 'Vote, sealed', text: 'This trial always votes "pay the community address". On the chain the choice is sealed until the opening time. Two confirmations: a message signature that vouches for the sealed vote, then the transaction.', label: 'Sign and vote', run: vote, done: () => state?.voted, wait: () => votingOver() ? 'late' : 0 },
  { title: 'Open the envelope', text: 'Anyone may do this, from any wallet.', label: 'Open', run: open, done: () => state?.opened, wait: () => openingOver() ? 'late' : state?.openFrom ? state.openFrom + 3 - now() : 0 },
  { title: 'Settle', text: 'Anyone may do this once the opening time is over. It pays the pot according to the opened vote, or keeps it if none was opened.', label: 'Settle', run: settle, done: () => state?.settled, wait: () => state?.openUntil ? state.openUntil + 2 - now() : 0 },
  { title: 'Take your tokens back', text: 'Returns the stand-in tokens. They have no value; this shows that the lock opens.', label: 'Unlock', run: unlock, done: () => state?.settled && state.locked === 0n, wait: () => stillLocked() ? 'locked' : 0 },
];

/** The first step still to do. A missed window is passed over, so that settling stays possible. */
function current() {
  const i = STEPS.findIndex(s => !s.done());
  if (i < 0 || !state) return i;
  if ((votingOver() || openingOver()) && i >= 3 && i <= 5) return state.settled ? (state.locked > 0n ? 7 : -1) : 6;
  return i;
}

function render() {
  const at = current();
  STEPS.forEach((step, i) => {
    const li = $('steps').children[i];
    const done = !!step.done();
    li.className = i === at ? 'now' : done ? 'done' : '';
    if (i === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    li.querySelector('.n').textContent = done ? '✓' : i + 1;
    const button = li.querySelector('button');
    let words = step.text;
    button.disabled = busy || (i > 0 && skew === null);
    if (i === at && step.wait) {
      const wait = step.wait();
      if (wait === 'late') words = 'The time for this step is over.';
      if (wait === 'locked') words = `The vote was not opened in time, so the stand-in tokens stay locked until ${local(state.lockedUntil)}. There is nothing more to do; they have no value.`;
      if (typeof wait === 'string' || wait > 0) button.disabled = true;
      if (wait > 0) words += ` Possible in ${until(wait)}, at ${local(now() + wait)}.`;
      else if (i === 3 || i === 4) words += ` ${until(state.closeAt - now())} left to vote.`;
      else if (i === 5) words += ` Do it before ${local(state.openUntil)}.`;
    }
    const text = li.querySelector('p');
    if (text.textContent !== words) text.textContent = words;
  });
  $('community').hidden = !!setup || !!saved.setupTx || !!saved.helperTx;
  const times = $('times');
  times.hidden = !state?.started || state.settled;
  if (!times.hidden) {
    const missed = votingOver() ? 'Voting closed without a vote. You can still settle later (the pot is then kept), or start over.'
      : openingOver() ? 'The vote was not opened in time, so it does not count and the tokens stay locked for 30 days. Settle keeps the pot; then start over to try again.' : '';
    const words = `${missed || `Voting closes ${local(state.closeAt)}. Open between ${local(state.openFrom)} and ${local(state.openUntil)}. Settle from ${local(state.openUntil)}.`} You can close this page; this link brings it back. Opening and settling work from any wallet:`;
    if (times.firstChild?.textContent !== words) {
      const p = document.createElement('p'); p.textContent = words;
      const a = document.createElement('a'); a.href = location.href.split('#')[0] + `#setup=${saved.setupTx}`; a.textContent = a.href;
      times.replaceChildren(p, a);
    }
  }
  $('again').hidden = !saved.setupTx && !saved.helperTx || busy;
}

async function refreshClock() { skew = (await read.getBlock('latest')).timestamp - Math.floor(Date.now() / 1000); }

let looking = Promise.resolve();
/** Read the chain again. It wins over anything remembered here. */
function look() {
  looking = looking.catch(() => {}).then(async () => {
    await refreshClock();
    // the setup may have been mined, or sped up, while the page was closed
    if (!saved.setupTx && saved.helperTx && (await read.getTransactionReceipt(saved.helperTx))?.status === 1) save({ setupTx: saved.helperTx });
    if (!saved.setupTx && !saved.helperTx) await findReplaced();
    if (!saved.setupTx) return;
    if (!setup) {
      const found = await setupOf(read, saved.setupTx);
      if (!found) return;
      // before anything is signed for it: a link could point at anyone's contracts
      const checks = await checkContracts(read, { ...found, standInToken: found.token, transactions: { setup: saved.setupTx } }, code.template);
      if (checks.some(c => !c.ok)) throw new Error('This link does not lead to SealedRoyalty. Do not use it.');
      setup = found;
    }
    state = await stateOf(read, setup);
    if (state.settled && result?.locked !== state.locked) await finish(state.locked);
    else if (!result) $('record').value = JSON.stringify({ chain: CHAIN, setupTx: saved.setupTx, ...setup, round: state.started ? { matchId: state.matchId, drandRound: state.drandRound, closeAt: state.closeAt, openFrom: state.openFrom, openUntil: state.openUntil } : undefined }, null, 1);
  });
  return looking;
}

/** Check the finished round from chain data and show the record. */
async function finish(locked) {
  result = { ...await checkTrial(read, saved.setupTx, code.template, fetchBeacon), locked };
  if (result.checks.some(c => c.ok === null)) result.locked = undefined; // try again at the next look
  const json = JSON.stringify({ ...result.record, verdict: result.verdict }, null, 1);
  $('record').value = json;
  $('download').hidden = false;
  $('download').href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
  const box = $('result');
  box.style.display = 'block';
  box.className = result.verdict === 'OK' ? '' : 'bad';
  box.replaceChildren();
  const add = (tag, text, parent = box) => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
  const { record } = result;
  add('h2', result.verdict === 'OK' ? `Everything matches. ${formatEther(record.round.paid)} tBNB was paid to the community address.`
    : result.verdict === 'NOT PAID' ? `Settled without a payment: the result was "${record.round.result}".` : `${result.verdict}: see the checks below.`);
  const table = add('table', '');
  for (const c of result.checks) { const row = add('tr', '', table); add('td', c.ok ? '✓' : c.ok === false ? '✗' : '?', row); add('td', c.name, row); }
  const p = add('p', '');
  for (const [name, href] of Object.entries(record.links)) {
    const a = add('a', name, p); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; p.append(' ');
  }
}

async function act(run, connecting = false) {
  if (busy) return;
  busy = true; render();
  say(connecting ? 'Choose the wallet and confirm.' : 'Confirm in your wallet.');
  try {
    await run();
    await look();
    const next = current();
    say(next < 0 ? 'All done.' : `Good. Next: ${STEPS[next].title.toLowerCase()}.`);
  } catch (err) { console.warn(err); say(plain(err), true); look().catch(() => {}); }
  busy = false; render();
}

for (const [i, step] of STEPS.entries()) {
  const li = document.createElement('li');
  li.innerHTML = '<span class="n"></span><div><h2></h2><p></p></div>';
  li.querySelector('h2').textContent = step.title;
  if (i === 1) {
    const input = Object.assign(document.createElement('input'), { id: 'community', placeholder: 'Community address (empty: your own)', spellcheck: false });
    input.setAttribute('aria-label', 'Community address');
    li.lastChild.append(input);
  }
  const button = document.createElement('button');
  button.textContent = step.label;
  button.onclick = () => act(step.run, i === 0);
  li.lastChild.append(button);
  $('steps').append(li);
}
$('community').value = saved.community ?? '';
$('again').onclick = () => {
  if (!state?.settled && !confirm('Start over? This trial stays on the chain; keep its link if you want to finish it later.')) return;
  localStorage.setItem(KEY, JSON.stringify({ earlier: [...saved.earlier ?? [], ...saved.setupTx ? [saved.setupTx] : []] }));
  location.href = location.href.split('#')[0];
  location.reload();
};
window.ethereum?.on?.('accountsChanged', () => { signer = undefined; render(); });
window.ethereum?.on?.('chainChanged', id => { if (Number(id) !== CHAIN) { signer = undefined; render(); } });

render();
try { await look(); say('Ready. Start with step 1.'); } catch (err) {
  console.warn(err);
  say(/not the setup|does not lead/.test(err.message) ? err.message : 'Cannot reach BNB testnet yet. Trying again.', true);
}
setInterval(render, 1000);
setInterval(() => { if (!busy) look().catch(err => console.warn(err)); }, 10_000);

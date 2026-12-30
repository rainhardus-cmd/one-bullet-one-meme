// A SealedRoyalty round with six voters on BNB testnet. The person's wallet signs one transaction. The six voters are
// temporary wallets made here and kept in this browser; they hold a little test gas and nothing of value.
import { BrowserProvider, Contract, ContractFactory, JsonRpcProvider, Wallet, formatEther, getBytes, getCreateAddress, hexlify, keccak256, parseEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { KNOWN_WRAPPERS } from '../../../engine/lib-js/verify.js';
import { fetchBeacon } from '../../../engine/lib-js/drand.js';
import { ENVELOPE_TYPES, domain, sealEnvelope } from '../../../engine/lib-js/envelope.js';
import { sigmaFor } from '../../scripts/open.js';
import { CHAIN, ENGINE, EXPLORER, OPTIONS, RPC, TOKEN_ABI, VAULT_ABI } from '../../trial/web/shared.js';
import { AMOUNTS, GAS_EACH, POT, SETUP_ABI, TEMPLATE, VOTERS, checkContracts, checkRound, contextOf, eventsOf, setupOf, stateOf } from './shared.js';
import code from 'contract-code';

const SHOW = ''; // the setup transaction of a finished round to show to people who open the plain page
const KEY = 'slow-fuse-crowd-97';
const NAMES = ['Keep it in the pot', 'Buy and burn', 'Pay the holders', 'Pay the community'];

const $ = id => document.getElementById(id);
const read = new JsonRpcProvider(RPC, CHAIN, { staticNetwork: true, batchMaxCount: 5, pollingInterval: 2000 });
let saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
const save = patch => { Object.assign(saved, patch); localStorage.setItem(KEY, JSON.stringify(saved)); };
const linked = /^#round=(0x[0-9a-fA-F]{64})$/.exec(location.hash)?.[1].toLowerCase();
const fresh = location.hash === '#new';
const watching = linked && linked !== saved.tx ? linked : !saved.keys && !fresh && SHOW ? SHOW : null; // somebody else's round: only look
const wallets = watching || !saved.keys ? [] : saved.keys.map(k => new Wallet(k, read));
const roundTx = () => watching ?? saved.tx;

let setup, state, result, tries = 0, skew = 0, busy = false, starting = false;
const choices = {}; // voter -> option, from the Opened events
const refusals = {}; // voter -> why the contract does not open it
const sealed = {}; // voter -> ciphertext
const now = () => Math.floor(Date.now() / 1000) + skew;
const pause = ms => new Promise(r => setTimeout(r, ms));
const clock = t => new Date((t - skew) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const left = s => { const m = Math.ceil(s / 60); return m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const make = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
function say(text, bad = false) { if ($('message').textContent !== text) $('message').textContent = text; $('message').className = bad ? 'bad' : ''; }

// ---------------------------------------------------------------- the one transaction of the person's wallet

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
    if ((await wallet.getNetwork()).chainId !== BigInt(CHAIN)) throw new Error('Switch the wallet to BNB Smart Chain Testnet first.');
  }
  return wallet.getSigner();
}

async function start() {
  const signer = await connect();
  const wrapper = new Contract(KNOWN_WRAPPERS[CHAIN], ['function estimateRequestPriceNative(uint32,uint32,uint256) view returns (uint256)'], read);
  const draw = await wrapper.estimateRequestPriceNative(100_000, 1, 5_000_000_000n) * 11n / 10n;
  const value = POT + GAS_EACH * BigInt(VOTERS.length) + draw;
  const have = await read.getBalance(signer.address), need = value + parseEther('0.002');
  if (have < need) throw new Error(`Wallet ${signer.address} has ${formatEther(have)} tBNB. Please choose one with at least ${formatEther(need)}.`);
  // the keys are stored before any money moves to them
  if (!saved.keys) save({ keys: VOTERS.map(() => Wallet.createRandom().privateKey) });
  const voters = saved.keys.map(k => new Wallet(k).address);
  say('Confirm the one transaction in your wallet.');
  const block = await read.getBlockNumber();
  const factory = new ContractFactory(SETUP_ABI, code.setup.bytecode, signer);
  const contract = await factory.deploy(TEMPLATE, signer.address, voters, AMOUNTS, POT, GAS_EACH, { value });
  const { from, nonce } = contract.deploymentTransaction();
  save({ sent: { from, nonce, block, at: Date.now() } });
}

/** The setup by its contract address: the same if the person sped the transaction up in the wallet. */
async function findSetup() {
  const { from, nonce, block, gone = 0 } = saved.sent;
  const address = getCreateAddress({ from, nonce });
  if (await read.getCode(address) !== '0x') {
    const last = await read.getBlockNumber();
    for (let at = block; at <= last; at += 5000) {
      const [log] = await read.getLogs({ address, fromBlock: at, toBlock: Math.min(at + 4999, last) });
      if (log) return save({ tx: log.transactionHash, sent: undefined });
    }
  } else if (await read.getTransactionCount(from, 'latest') > nonce) {
    // its place was taken by something else: cancelled, or refused by the chain. A slow node gets a few more looks.
    save({ sent: gone > 4 ? undefined : { ...saved.sent, gone: gone + 1 } });
    if (gone > 4) say('The transaction was cancelled or refused. You can start again.', true);
  }
}

// ---------------------------------------------------------------- what the six temporary wallets do

const gas = async () => ({ gasPrice: BigInt(await read.send('eth_gasPrice', [])) });
async function mined(sending) {
  const { hash } = await sending;
  for (let i = 0; i < 60; i++) {
    const receipt = await read.getTransactionReceipt(hash);
    if (receipt?.status === 1) return;
    if (receipt) throw new Error('refused by the chain');
    await pause(1500);
  }
  throw new Error('not on the chain yet'); // the next look starts again from what the chain says
}
const vaultAs = i => new Contract(setup.vault, VAULT_ABI, wallets[i]);

async function castVote(i) {
  const me = wallets[i], { option, cheat } = VOTERS[i], context = contextOf(state);
  let { ciphertext, signature } = await sealEnvelope({ context, signer: me, side: 0, option });
  if (cheat) {
    const bytes = cheat === 'copy' ? getBytes(sealed[wallets[0].address]) : getBytes(ciphertext).slice();
    if (cheat === 'spoil') bytes[100] ^= 1; // one bit of the middle part, which the contract cannot check when it is sent
    ciphertext = bytes;
    signature = await me.signTypedData(domain(CHAIN, ENGINE), ENVELOPE_TYPES, { roundId: context.roundId, side: 0, ciphertextHash: keccak256(bytes) });
  }
  const token = new Contract(setup.token, TOKEN_ABI, me);
  if (await token.allowance(me.address, setup.vault) < AMOUNTS[i]) await mined(token.approve(setup.vault, AMOUNTS[i], await gas()));
  await mined(vaultAs(i).vote(hexlify(ciphertext), AMOUNTS[i], signature, await gas()));
}

/** Every honest vote is opened by another voter's wallet: anyone may do it. */
async function openVotes() {
  const signature = await fetchBeacon(state.drandRound);
  await all(state.voters.map((v, i) => async () => {
    if (!v.voted || v.opened || refusals[v.address]) return;
    const args = [1, v.address, sealed[v.address], sigmaFor(signature, sealed[v.address])];
    if (!VOTERS[i].cheat) return mined(vaultAs((i + 1) % 4).open(...args, await gas()));
    // ask the contract without sending: a refusal costs nothing
    try { await vaultAs(i).open.staticCall(...args); } catch (err) { if (err.reason) refusals[v.address] = err.reason; else throw err; }
  }));
}

/** Run side by side; report the first failure after all have ended. */
async function all(jobs) {
  const failed = (await Promise.allSettled(jobs.map(j => j()))).find(r => r.status === 'rejected');
  if (failed) throw failed.reason;
}

async function tidyUp() {
  await all(wallets.map((me, i) => async () => {
    if (state.voters[i].opened && state.voters[i].locked > 0n) await mined(vaultAs(i).unlock(await gas()));
    const { gasPrice } = await gas(), rest = await read.getBalance(me.address) - 21_000n * gasPrice;
    if (rest > parseEther('0.00001')) await mined(me.sendTransaction({ to: setup.founder, value: rest, gasLimit: 21_000n, gasPrice }));
  }));
  save({ tidy: true });
}

/** The next thing to do, decided from chain state only, so that a reload continues where it was. */
async function work() {
  if (!wallets.length || !state) return;
  if (state.settled) return saved.tidy || !result ? undefined : tidyUp();
  if (now() < state.closeAt - 5) {
    await all(state.voters.map((v, i) => async () => { if (!v.voted && VOTERS[i].cheat !== 'copy') await castVote(i); }));
    await look();
    if (!state.voters[5].voted && sealed[wallets[0].address]) await castVote(5);
  } else if (now() >= state.openFrom + 3 && now() < state.openUntil) await openVotes();
  else if (now() >= state.openUntil + 2) await mined(vaultAs(0).settle(await gas()));
}

// ---------------------------------------------------------------- reading and showing

async function look() {
  skew = (await read.getBlock('latest')).timestamp - Math.floor(Date.now() / 1000);
  if (!watching && !saved.tx && saved.sent) await findSetup();
  if (!roundTx()) return;
  if (!setup) {
    const found = await setupOf(read, roundTx());
    if (!found) return;
    const checks = await checkContracts(read, found, code.template);
    if (checks.some(c => !c.ok)) throw new Error('This link does not lead to a Slow Fuse round of this page.');
    setup = found;
  }
  state = await stateOf(read, setup);
  if (state.voters.some(v => (v.voted && !sealed[v.address]) || (v.opened && choices[v.address] === undefined))) {
    const events = await eventsOf(read, setup);
    for (const e of events.Voted ?? []) sealed[e.args.voter] = e.args.ciphertext;
    for (const e of events.Opened ?? []) choices[e.args.voter] = Number(e.args.option);
  }
  if (state.settled && !result) {
    const checked = await checkRound(read, roundTx(), code.template, fetchBeacon);
    // the node may not list the last events yet, or give no old balance: look again, a few times for the second
    if (checked.verdict === 'NOT FINISHED') return;
    if (checked.verdict !== 'INCOMPLETE' || ++tries > 3) result = checked;
    showResult(checked);
  }
  if (!result) $('record').value = JSON.stringify({ chain: CHAIN, setupTx: roundTx(), vault: setup.vault, token: setup.token, matchId: state.matchId, drandRound: state.drandRound }, null, 1);
}

const stuck = () => saved.sent && !roundTx() && Date.now() - saved.sent.at > 300_000;

function render() {
  const mine = !watching && !!roundTx();
  $('start').hidden = !!roundTx() || !!saved.sent;
  $('go').disabled = starting;
  $('voters').replaceChildren(...VOTERS.map((v, i) => {
    const s = state?.voters[i], address = s?.address, choice = choices[address];
    const cheated = v.cheat && state && now() >= state.openFrom + 3 && s?.voted;
    const li = make('li', '', choice !== undefined ? 'opened' : cheated ? 'refused' : '');
    const shown = choice !== undefined ? NAMES[choice] : cheated ? 'Does not open' : s?.voted ? 'Sealed' : state ? (now() < state.closeAt ? 'Not voted yet' : 'No vote') : '';
    li.append(make('b', `${v.name}, ${v.tokens} tokens`), make('span', shown, 'choice'));
    // before the opening time the script itself is no secret; the envelope on the chain is
    const why = refusals[address] ? ` The contract says: "${refusals[address]}".` : '';
    const note = make('small', cheated ? `This voter ${v.plan}. It does not count, and its tokens stay locked for 30 days.${why}`
      : choice !== undefined ? 'Opened by anyone, counted by the contract. ' : v.cheat ? `This voter ${v.plan}. ` : '');
    if (s?.voted && sealed[address] && choice === undefined && !cheated) note.append('On the chain: ', make('code', `${sealed[address].slice(0, 26)}…`));
    if (address) note.append(' ', Object.assign(make('a', 'wallet'), { href: `${EXPLORER}/address/${address}`, target: '_blank', rel: 'noopener noreferrer' }));
    li.append(note);
    return li;
  }));
  $('times').hidden = $('count').hidden = !state;
  $('again').hidden = !stuck();
  if (!state) return;
  $('times').textContent = `Voting until ${clock(state.closeAt)}. Envelopes can be opened from ${clock(state.openFrom)} to ${clock(state.openUntil)}. The pot is paid after that.`;
  $('times').hidden = state.settled;
  const most = state.weight.reduce((a, b) => (b > a ? b : a)), scale = Number(most) || 1;
  const winner = state.weight.findIndex(w => w === most && most > 0n);
  $('count').hidden = now() < state.openFrom;
  $('count').replaceChildren(make('h2', state.settled ? 'The count' : 'The count so far'), ...state.weight.map((w, i) => {
    const row = make('div', '', `bar${i === winner ? ' win' : ''}`), bar = make('i');
    bar.style.width = `${100 * Number(w) / scale}%`;
    row.append(make('span', NAMES[i]), bar, make('span', String(w / 10n ** 18n)));
    return row;
  }));
  $('share').hidden = false;
  const a = $('share').lastChild;
  a.href = a.textContent = `${location.href.split('#')[0]}#round=${roundTx()}`;
  $('again').hidden = !state.settled || (mine && !saved.tidy);
}

function status() {
  if (starting) return;
  if (!roundTx()) return saved.sent ? say(stuck() ? 'The chain has not seen the transaction yet. Look in the wallet. If it is gone there, start again below.' : 'Sent. Waiting for the chain...') : undefined;
  if (!state) return say('Reading the chain...');
  const votes = state.voters.filter(v => v.voted).length, open = state.voters.filter(v => v.opened).length, t = now();
  if (state.settled && !result) return say('The pot is paid. Checking the round...');
  if (state.settled) return say(watching || saved.tidy ? 'This round is finished.' : 'Finished. Returning the leftover test BNB to your wallet.');
  if (t < state.closeAt && votes < 6) return say(`Voting: ${votes} of 6 envelopes are on the chain.${watching ? '' : ' Keep this page open.'}`);
  if (t < state.openFrom + 3) return say(`${votes} envelopes are on the chain and nobody can read them yet. They can be opened in ${left(state.openFrom + 3 - t)}.${watching ? '' : ' Keep this page open.'}`);
  if (t < state.openUntil && open < 4) return say(`The seals can be opened now: ${open} of 4 honest votes are open.`);
  if (t < state.openUntil + 2) return say(`All honest votes are open. The pot can be paid in ${left(state.openUntil + 2 - t)}.${watching ? '' : ' You can close this page and come back any time after that.'}`);
  say(watching ? 'The pot can be paid now. Anyone may do it.' : 'Paying the pot...');
}

function showResult({ verdict, checks, record }) {
  $('result').hidden = false;
  const paid = record.result === 'community' ? `${formatEther(record.paid)} tBNB went to the community address.` : `The result was "${record.result}".`;
  $('result').firstElementChild.textContent = verdict === 'OK' ? `Everything matches. ${paid}` : `${verdict}: see the checks below.`;
  $('checks').replaceChildren(...checks.map(c => make('li', `${c.ok ? '✓' : c.ok === false ? '✗' : '?'} ${c.name}`)));
  const link = (text, tx) => Object.assign(make('a', text), { href: `${EXPLORER}/tx/${tx}`, target: '_blank', rel: 'noopener noreferrer' });
  const all = [['set up', record.setupTx], ...record.voters.flatMap(v => [[`${v.name}: vote`, v.voteTx], [`${v.name}: opened`, v.openTx]]), ['settled', record.settleTx]].filter(([, tx]) => tx);
  $('links').replaceChildren(...all.flatMap(([text, tx]) => [link(text, tx), ' · ']).slice(0, -1));
  $('record').value = JSON.stringify({ ...record, verdict }, null, 1);
}

$('go').onclick = async () => {
  if (starting) return;
  starting = true; render();
  try { say('Choose the wallet and confirm.'); await start(); location.hash = ''; location.reload(); } catch (err) {
    console.warn(err);
    say(err.code === 'ACTION_REJECTED' || err.info?.error?.code === 4001 ? 'You cancelled it in the wallet. Nothing was sent.' : err.shortMessage ?? err.message, true);
    starting = false; render();
  }
};
$('again').onclick = () => {
  if (stuck()) { save({ sent: undefined }); return location.reload(); } // same six wallets
  if (saved.tidy) localStorage.setItem(KEY, JSON.stringify({ earlier: [...saved.earlier ?? [], saved.tx] }));
  location.href = `${location.href.split('#')[0]}#new`;
  location.reload();
};

/** Keep the screen awake while something is still to do here. */
async function stayAwake() {
  if (wallets.length && state && !state.settled && document.visibilityState === 'visible') await navigator.wakeLock?.request('screen').catch(() => {});
}
document.addEventListener('visibilitychange', stayAwake);

async function tick() {
  if (busy || starting) return;
  busy = true;
  try { await look(); render(); status(); await work(); await look(); render(); status(); } catch (err) {
    console.warn(err);
    render();
    say(/does not lead|not the setup/.test(err.message) ? err.message : `Something did not go through; trying again. (${(err.reason ?? err.shortMessage ?? err.message).slice(0, 120)})`, true);
  }
  busy = false;
}
render();
await tick();
if (!roundTx() && !saved.sent) say('Ready.');
stayAwake();
setInterval(tick, 8000);
setInterval(() => { if (state && !busy) { render(); status(); } }, 15_000);

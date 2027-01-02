// Cheat the count: 32 real ballots of round 3 of the live vault, a claim that the visitor makes up, and the contract's own answer.
import { read, context, ballotId, fetchSignature } from '../lib/seal.js';
import { $, element, link, word, sleep, ask, getBallots, bars, OPTIONS } from './common.js';
import { firstLie, tally, winner, steal } from './judge.js';
import { host } from '../../demo/host.js';
import { noise, point, rest } from './scribble.js';
import round from './round-3.json';

const SEAL = '0x1Fc4C25C2e20330F863f44d007208205db27Cc40', OPEN = '0x8a5ac3be'; // open(uint256[2],uint256[4],uint256,bytes32)
const USABLE = '0xb860584e'; // isPoint(uint256[4])
const SHORT = ['Keep', 'Burn', 'Holders', 'Community'], POT = '0.0022 BNB';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, pause = (s) => sleep(calm ? 0 : s);
const ballots = round.ballots.map((b) => ({ u: b.slice(0, 4).map(BigInt), c: b[4], nullifier: BigInt(b[5]), ctx: context({ chainId: 97, vault: round.vault, n: round.n, nullifier: b[5] }) }));
let signature = round.signature.map(BigInt), truth, claimed;

const say = (o) => `“${OPTIONS[o]}”`;
const set = (a, path) => { a.href = `https://testnet.bscscan.com/${path}`; };
set($('vault-link'), `address/${round.vault}`);
set($('seal-link'), `address/${SEAL}`);
set($('real-lie'), 'tx/0x7ae5a2f4de9642f3598a84577b0f637b0eb8259229b99c6e75bd94faf70f2269');
set($('real-catch'), 'tx/0xd2852289c2a777ac08c20347e7bab8709ef066f213dabe1b20ae27b7716d8cc8');

function show() {
  [...$('sheet').children].forEach((li, i) => {
    const button = li.firstChild, lie = claimed[i] !== truth[i];
    button.className = lie ? 'lie' : '';
    button.lastChild.textContent = SHORT[claimed[i]];
    button.setAttribute('aria-label', `Ballot ${i + 1}: ${OPTIONS[claimed[i]]}${lie ? `, really ${OPTIONS[truth[i]]}` : ''}`);
  });
  const counts = tally(claimed), won = winner(counts, signature), lies = claimed.filter((o, i) => o !== truth[i]).length;
  $('bars').replaceChildren(element('p', lies ? `Your count, with ${lies} ${lies === 1 ? 'lie' : 'lies'}` : 'The true count'), ...bars(counts, won), element('p', `Then the pot of ${POT} goes to: ${OPTIONS[won]}.`));
  $('steal').disabled = won === 1;
}

async function start() {
  try { signature = await fetchSignature(round.drandRound); } catch { /* the recorded one is the same: the chain's check below still counts */ }
  truth = [];
  for (const b of ballots) { truth.push(read(b, signature, b.ctx)); await sleep(0); }
  claimed = [...truth];
  $('sheet').replaceChildren(...ballots.map((_, i) => {
    const li = element('li'), button = element('button');
    button.type = 'button';
    button.append(element('small', String(i + 1)), element('span'));
    button.onclick = () => { claimed[i] = (claimed[i] + 1) % 4; show(); };
    li.append(button);
    return li;
  }));
  show();
  $('claim').disabled = false;
  $('checked').textContent = 'Opened with drand’s public key. Asking the chain whether these are its ballots…';
  try {
    const ids = await getBallots(round.vault, round.n);
    $('checked').textContent = ids.length === ballots.length && ids.every((id, i) => id === ballotId(ballots[i]))
      ? '✓ All 32 opened in your browser, and the vault on BNB testnet has exactly these.' : 'These are not the ballots that the chain has. Do not trust this page.';
  } catch { $('checked').textContent = 'Opened in your browser. The chain did not answer, so this page could not compare them.'; }
}

function step(text, state = 'now') {
  const last = $('steps').lastChild;
  if (last && state === 'now') last.className = 'done';
  const li = element('li', text, state);
  $('steps').append(li);
  return li;
}
function end(title, lines, next) {
  $('steps').lastChild.className = 'done';
  $('result').replaceChildren(element('h2', title), ...lines.map((l) => (typeof l === 'string' ? element('p', l) : l)));
  $('result').hidden = $('again').hidden = false;
  $('again').textContent = next;
  $('result').scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
}

async function claim() {
  const mine = [...claimed], counts = tally(mine), won = winner(counts, signature), right = winner(tally(truth), signature);
  $('edit').hidden = true; $('trial').hidden = false; $('result').hidden = $('again').hidden = true;
  $('steps').replaceChildren();
  step(`You claim: ${counts.map((c, i) => `${c} ${SHORT[i].toLowerCase()}`).join(', ')}. Your pretend 0.05 BNB is in the vault.`);
  $('trial').scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  await pause(1.2);
  const lie = firstLie(mine, truth);
  if ($('alone').checked) {
    host('Zzz…', true);
    step('Three minutes pass. Nobody checks.');
    await pause(1.5);
    if (lie < 0) return end('Right, and paid.', [`Your count was true. Your deposit is back, and the pot goes to ${say(won)}.`], 'Now cheat');
    host('I open ballots. I do not do arithmetic for you. Somebody has to look.');
    return end('Your lie stands.', [won === right ? `The winner is the same, but the chain now has a wrong count, and your deposit is back.` : `The pot goes to ${say(won)}. The holders wanted ${say(right)}. Your deposit is back.`,
      'This is the limit of the design, and we say so: somebody has to check within the window. It takes one honest person anywhere, they need no permission, and a lie pays them half of your deposit.'], 'Cheat again, with somebody watching');
  }
  const note = step('A watcher opens every ballot, as anybody can…');
  const began = performance.now();
  let found = -1;
  for (let i = 0; i < ballots.length && found < 0; i++) {
    if (read(ballots[i], signature, ballots[i].ctx) !== mine[i]) found = i;
    note.textContent = `A watcher opens every ballot, as anybody can: ${i + 1} of 32`;
    await sleep(0);
  }
  const took = (performance.now() - began) / 1000, seconds = took < 0.1 ? 'under 0.1' : took.toFixed(1);
  if (found < 0) {
    note.textContent = `A watcher opened all 32 in ${seconds} s, here in your browser. Every one is as you said.`;
    await pause(1);
    step('Nobody can object. After three minutes the count stands.');
    await pause(1);
    host('Honest? You? Well. The deposit is yours again.');
    return end('Right, and paid.', [`Your deposit comes back, and the pot goes to ${say(won)}. This is what really happened in this round.`, link('See the real payout', `tx/${round.settle}`)], 'Now cheat');
  }
  note.textContent = `A watcher found it in ${seconds} s, here in your browser: ballot ${found + 1} is not what you said.`;
  await pause(1);
  const asked = step(`It makes the contract open ballot ${found + 1}. Asking the contract on BNB testnet…`);
  const b = ballots[found];
  let answer;
  try { answer = Number((await ask(SEAL, OPEN + [...signature, ...b.u, b.c, b.ctx].map(word).join('')))[0]); } catch { /* said below */ }
  asked.textContent = answer === undefined ? `BNB testnet did not answer just now. Your browser reads ballot ${found + 1} as ${say(truth[found])}.`
    : `The contract on BNB testnet opened ballot ${found + 1} just now: ${say(answer)}. You said ${say(mine[found])}.`;
  await pause(1.4);
  step('Your claim is void. Anybody can bring the right count.');
  await pause(0.8);
  host('Caught. I never explode, but your deposit just did.');
  const lies = mine.filter((o, i) => o !== truth[i]).length;
  end('Caught.', [lies > 1 ? `You told ${lies} lies. One was enough.` : 'One ballot of 32, and it was enough.',
    `Your pretend deposit of 0.05 BNB is gone: half went to the watcher, half into the pot. The pot goes to ${say(right)}, as the holders voted.`,
    'Nobody had to trust the watcher. It only pointed at a ballot, and the contract read it.'], 'Cheat again');
}
$('claim').onclick = claim;
$('steal').onclick = () => { claimed = steal(truth, 1); show(); };
$('again').onclick = () => {
  $('trial').hidden = true; $('edit').hidden = false;
  host('Back again? Change one. Nobody is looking.');
  show();
};

// Spoil a ballot: first the visitor's text as raw numbers, then as a real point of the curve whose secret nobody has.
const tried = new Set();
async function spoil() {
  const text = $('nonsense').value, list = $('spoiled'), { c, nullifier } = rest(text);
  const line = (words) => { const li = element('li', words, 'now'); list.append(li); return li; };
  $('spoil').disabled = true;
  list.replaceChildren();
  const first = line('Sent as it is: four numbers made of your text. Asking the contract…');
  try {
    const [raw] = await ask(SEAL, USABLE + noise(text).map(word).join(''));
    first.textContent = raw === 0n ? 'Sent as it is: refused. The contract says that this is not a ballot, so it never gets in.' : 'Sent as it is: the contract accepts it. That is one chance in more than you can count!';
    first.className = 'done';
    await pause(0.8);
    const second = line('So we help you: we turn your text into a valid ballot. Nobody knows its secret. Asking again…');
    await sleep(0.05);
    const u = point(text), [valid] = await ask(SEAL, USABLE + u.map(word).join(''));
    if (valid !== 1n) throw new Error('not usable');
    second.textContent = 'So we help you: we turn your text into a valid ballot, and nobody knows its secret. Accepted.';
    second.className = 'done';
    await pause(0.8);
    const third = line('The deadline passes. You say nothing. The contract opens it with drand’s key…');
    const ctx = context({ chainId: 97, vault: round.vault, n: round.n, nullifier }), [answer] = await ask(SEAL, OPEN + [...signature, ...u, c, ctx].map(word).join(''));
    third.textContent = `The deadline passes. You say nothing. The contract opens it anyway: ${say(Number(answer))}.`;
    third.className = 'done';
    tried.add(text);
    line(tried.size > 1 ? `${tried.size} texts so far, and every one would count as a vote. No ballot stays shut.` : 'It would count as a vote like any other. Try another text: every one opens to one of the four.').className = 'done';
  } catch {
    list.lastChild.textContent = 'BNB testnet did not answer just now. Please try again.';
  }
  $('spoil').disabled = false;
  $('spoil').textContent = 'Try another text';
}
$('spoil').onclick = spoil;
$('nonsense').onkeydown = (event) => { if (event.key === 'Enter' && !$('spoil').disabled) spoil(); };
start();

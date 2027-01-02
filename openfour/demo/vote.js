import { seal, read, context, roundAt, roundTime, fetchSignature, isBeacon } from '../lib/seal.js';
import { draw } from './crowd.js';
import { host } from './host.js';

const OPTIONS = [
  ['Keep it', 'save it for the next vote'],
  ['Buy and burn', 'buy the token and destroy it'],
  ['Pay holders', 'share it among all holders'],
  ['Community', 'send it to the community wallet'],
];
const SEATS = 16; // as few as the contract allows
const LIKES = [0.2, 0.3, 0.3, 0.2]; // how much the 15 others like each option
const WAIT = 20; // seconds
const $ = (id) => document.getElementById(id);
const now = () => Date.now() / 1000;
const sleep = (s) => new Promise((done) => setTimeout(done, s * 1000));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let run = 0;

function element(tag, text, className) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
}

function show(ballots) {
  $('ballots').hidden = false;
  $('ballots').className = 'many';
  $('ballots').replaceChildren(...ballots.map((b, i) => {
    const li = element('li', undefined, [b.mine && 'you', b.opened !== undefined && 'opened'].filter(Boolean).join(' '));
    li.append(element('b', `Ballot ${i + 1}${b.mine ? ', yours' : ''}`), element('span', b.opened === undefined ? 'sealed' : OPTIONS[b.opened][0], 'choice'));
    li.append(element('code', `${b.u[0].toString(16).slice(0, 9)}…`));
    return li;
  }));
}

const tally = (ballots) => ballots.reduce((t, b) => (t[b.opened]++, t), [0, 0, 0, 0]);
const winner = (t) => t.indexOf(Math.max(...t));
/** What the 15 others want. Drawn again if the vote would end in a tie. */
function crowd(mine) {
  for (;;) {
    const all = [mine, ...Array.from({ length: SEATS - 1 }, () => draw(LIKES))];
    const counts = all.reduce((t, k) => (t[k]++, t), [0, 0, 0, 0]);
    if (counts.filter((n) => n === Math.max(...counts)).length === 1) return all;
  }
}

function finish(ballots, refused) {
  const counts = tally(ballots);
  const won = winner(counts);
  const mine = ballots.findIndex((b) => b.mine);
  const box = $('result');
  box.replaceChildren(element('h2', refused ? 'It opened without you.' : 'Every ballot opened.'));
  box.append(element('p', refused
    ? `You refused, and your vote for “${OPTIONS[ballots[mine].opened][0]}” still counted. Anyone can open any ballot, so nobody waits for the voter.`
    : 'Nobody had to send a key. Anyone can open any ballot once the time has come.'));
  box.append(element('p', `And you stay hidden. Everybody now reads “${OPTIONS[ballots[mine].opened][0]}” on ballot ${mine + 1}. Only this browser knows that it is yours: to all others it comes from one of ${SEATS} voters.`));
  counts.forEach((n, i) => {
    const bar = element('div', undefined, i === won ? 'bar win' : 'bar');
    const line = element('i');
    line.style.width = `${100 * n / SEATS}%`;
    bar.append(element('span', OPTIONS[i][0]), line, element('span', String(n)));
    box.append(bar);
  });
  box.append(element('p', `Result: ${OPTIONS[won][0]}.`));
  box.lastChild.style.marginTop = '12px';
  const next = element('a', 'Your vote is secret, and it counted. Could somebody lie about the count? Try it →', 'next');
  next.href = './lie.html';
  box.append(next);
  box.hidden = false;
}

async function vote(option) {
  const id = ++run;
  $('pick').hidden = true; $('wait').hidden = false; $('result').hidden = true; $('again').hidden = true;
  $('refuse').disabled = false; $('peek').disabled = true; $('reply').textContent = $('choice').textContent = '';
  $('status').textContent = `Sealing ${SEATS} ballots…`;
  $('rope').style.width = '100%';
  host('Zzz… Wake me when the fuse is gone.', true);
  await sleep(0.05);
  const round = roundAt(now() + WAIT);
  const place = Math.floor(Math.random() * SEATS); // where my ballot lands among the others
  const choices = crowd(option);
  [choices[0], choices[place]] = [choices[place], choices[0]];
  const ballots = [];
  for (const [i, choice] of choices.entries()) {
    const ctx = context({ chainId: 97, vault: 0, n: round, voter: i + 1 });
    ballots.push({ mine: i === place, ctx, ...seal(choice, round, ctx) });
    if (i % 4 === 3) await sleep(0); // let the page breathe
  }
  if (id !== run) return;
  choices.fill(undefined);
  $('choice').textContent = `Your choice: ${OPTIONS[option][0]}. Only this page knows it. Below is what everybody can see: one of these is yours.`;
  option = undefined;
  show(ballots);
  const start = now();
  const end = roundTime(round);
  let refused = false;
  $('peek').disabled = false;
  $('refuse').onclick = () => {
    refused = true;
    $('refuse').disabled = true;
    host('Refuse all you like. Nobody needs you to open it.', true);
    $('reply').textContent = 'Noted: you will not help to open your ballot. Let’s see.';
  };
  $('peek').onclick = async () => {
    $('peek').disabled = true;
    const newest = roundAt(now()) - 2;
    try {
      const signature = await fetchSignature(newest);
      if (id !== run || now() >= end) return;
      $('reply').textContent = isBeacon(round, signature) ? 'It opened early. That should not happen.'
        : `No. These ballots need drand’s key for round ${round}. The newest key is for round ${newest}. The next ones do not exist yet.`;
    } catch { $('reply').textContent = 'drand did not answer. The ballots stay shut.'; }
    $('peek').disabled = now() >= end;
  };
  while (now() < end) {
    const left = end - now();
    $('rope').style.width = `${100 * left / (end - start)}%`;
    $('status').textContent = `All sealed. The key does not exist yet: ${Math.ceil(left)} s`;
    await sleep(calm ? 1 : 0.1);
  }
  $('rope').style.width = '0%';
  $('peek').disabled = $('refuse').disabled = true;
  $('status').textContent = 'Getting the key from drand…';
  let signature;
  for (let tries = 0; !signature; ++tries) {
    try { signature = await fetchSignature(round); } catch {
      if (tries === 3) $('reply').textContent = 'drand is slow to answer. Still trying.';
      await sleep(1);
    }
  }
  $('status').textContent = 'The key is public. Opening every ballot.';
  host('No boom. Just every ballot, open.');
  $('reply').textContent = '';
  for (const b of ballots) {
    await sleep(calm ? 0 : 0.12);
    b.opened = read(b, signature, b.ctx);
    show(ballots);
  }
  $('wait').hidden = true;
  finish(ballots, refused);
  $('again').hidden = false;
  $('result').scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
}

$('options').append(...OPTIONS.map(([name, hint], i) => {
  const b = element('button', name);
  b.type = 'button';
  b.append(element('small', hint));
  b.onclick = () => vote(i);
  return b;
}));
$('again').onclick = () => {
  $('result').hidden = $('ballots').hidden = $('again').hidden = true;
  $('pick').hidden = false;
  host('Again? My fuse is ready.');
};

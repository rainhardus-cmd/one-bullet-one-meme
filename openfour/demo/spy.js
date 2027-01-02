import { draw, exposure, knowledge } from './crowd.js';
import { $, element, OPTIONS } from './common.js';
import { host } from './host.js';

const EVEN = [0.25, 0.25, 0.25, 0.25], LOUD = [0.1, 0.7, 0.1, 0.1];
const percent = (x) => (x === 0 ? '0%' : x < 0.001 ? 'under 0.1%' : x > 0.999 && x < 1 ? 'over 99.9%' : `${+(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const seats = $('seats'), spy = $('spy'), loud = $('loud');
const wish = new URLSearchParams(location.search), number = (name, otherwise) => (/^\d{1,3}$/.test(wish.get(name) ?? '') ? Number(wish.get(name)) : otherwise);
seats.value = number('seats', 16);
spy.max = seats.value - 1;
spy.value = number('spy', 0);
let round, played = 0, right = 0;

function settings() {
  const n = Number(seats.value);
  spy.max = n - 1; // Ava has one
  const mine = Number(spy.value), honest = n - mine;
  return { n, mine, honest, likes: loud.checked ? LOUD : EVEN };
}
function show() {
  const { n, mine, honest, likes } = settings();
  $('seats-out').textContent = n;
  $('spy-out').textContent = mine;
  const { guess, certain } = exposure(honest, likes);
  $('sum').textContent = honest === 1 ? 'Ava holds the only seat that is not yours. Her ballot is the one you did not cast. She is not hidden at all.'
    : `Ava is one of ${honest} honest seats. Your best guess about her is right in ${percent(guess)} of rounds.`;
  $('sum2').textContent = honest === 1 ? '' : `Knowing only what people like, you would be right in ${percent(Math.max(...likes))}. In ${percent(certain)} of rounds all honest ballots say the same, and nothing is left to guess.`;
  $('low').hidden = n >= 16;
  $('round').hidden = true;
  $('play').textContent = 'Open the ballots';
  round = undefined; played = right = 0;
}
function play() {
  const { mine, honest, likes } = settings();
  const votes = Array.from({ length: honest }, () => draw(likes));
  const all = [...votes.map((k) => ({ k })), ...Array.from({ length: mine }, () => ({ k: draw(EVEN), own: true }))];
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  round = { ava: votes[0], chances: knowledge(OPTIONS.map((_, k) => votes.filter((v) => v === k).length), honest) };
  $('chips').replaceChildren(...all.map(({ k, own }) => element('li', own ? `${OPTIONS[k]} (yours)` : OPTIONS[k], own ? 'own' : '')));
  $('options').replaceChildren(...OPTIONS.map((text, k) => { const b = element('button', text); b.type = 'button'; b.onclick = () => guess(k); return b; }));
  $('bars').replaceChildren();
  $('status').textContent = '';
  $('ask').hidden = $('options').hidden = false;
  $('round').hidden = false;
  $('play').textContent = 'Another round';
  $('round').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  host('There they are. One of them is hers. Which one? I will not tell.');
}
function guess(k) {
  const { ava, chances } = round, most = Math.max(...chances);
  played++;
  if (k === ava) right++;
  $('status').textContent = `${k === ava ? 'Right' : 'Wrong'}: Ava voted “${OPTIONS[ava]}”. ${most === 1 ? 'The ballots gave her away.' : 'The ballots alone did not tell you.'}`;
  $('bars').replaceChildren(element('p', 'What the open ballots told you about her:'), ...OPTIONS.map((text, i) => {
    const row = element('div', undefined, `bar${chances[i] === most ? ' win' : ''}`), bar = element('i');
    bar.style.width = `${chances[i] * 100}%`;
    row.append(element('span', text), bar, element('span', percent(chances[i])));
    return row;
  }));
  $('score').textContent = `You were right in ${right} of ${played}. In a real round nobody would tell you whether you were.`;
  $('options').hidden = true;
  host(most === 1 ? 'All the honest ballots say the same. Even I cannot hide that.' : k === ava ? 'A lucky guess. Or was it? Try again with more honest seats.' : 'No. The chain does not know either.', most === 1);
}
for (const input of [seats, spy, loud]) input.addEventListener('input', show);
$('play').onclick = play;
for (const b of $('cases').children) b.onclick = () => { seats.value = b.dataset.seats; spy.max = seats.value - 1; spy.value = b.dataset.spy; loud.checked = Boolean(b.dataset.loud); show(); };
$('table').replaceChildren(...[1, 2, 3, 5, 8, 16, 32, 64].map((n) => {
  const { guess, certain } = exposure(n, EVEN), row = element('tr');
  row.append(element('td', n), element('td', percent(guess)), element('td', percent(certain)));
  return row;
}));
show();

// Your coin: the visitor's token and vote, played by a public node on today's BNB Chain. lib/today.js does the work, this shows it.
import { Today, NODES, REGISTRY } from '../lib/today.js';
import code from '../lib/template.json';
import { $, element, bars, sleep, OPTIONS } from './common.js';
import { host } from '../../demo/host.js';

const HINTS = ['Leave it in the pot for the next vote', 'Buy the coin back and destroy it', 'Share it out among all holders', 'Send it to the community wallet'];
const files = { wasm: './semaphore-12.wasm', zkey: './semaphore-12.zkey' };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, pause = (s) => sleep(calm ? 0 : s);
const bnb = (wei) => `${(Number(wei) / 1e18).toFixed(3)} BNB`, short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`, big = (n) => Math.round(n).toLocaleString('en');
$('registry').href = `https://bscscan.com/address/${REGISTRY}`;
$('nodes').textContent = NODES.map((n) => new URL(n).host).join(', or if it does not answer ');
let today, running = false;

function step(text, small) {
  const last = $('steps').lastChild;
  if (last) last.className = 'done';
  const li = element('li', text, 'now');
  if (small) li.append(element('small', small));
  $('steps').append(li);
  return li;
}
const write = (li, text, small) => { li.textContent = text; if (small) li.append(element('small', small)); };

async function play(option) {
  if (running) return;
  running = true;
  const symbol = $('coin').value.trim().toUpperCase().replace(/[^\p{L}\p{N}$._-]/gu, '').slice(0, 10) || 'MYMEME';
  $('pick').hidden = true; $('play').hidden = false;
  $('steps').replaceChildren(); $('result').hidden = $('again').hidden = $('save').hidden = $('how').hidden = true;
  $('steps').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' });
  host(`${symbol}? I have seen worse. Let us see what the chain says.`);
  let line = step('Asking a public node for BNB Chain as it is…');
  try {
    today = new Today(code, { name: symbol, symbol });
    const r = await today.run([option, 0, 1, 2, 3, 0, 1, 2, 3], { files, tell: (what, v) => {
      if (what === 'begin') { write(line, `BNB Chain, block ${big(v.number)}, ${new Date(v.time * 1000).toLocaleTimeString()}. From here on it is your chain.`); line = step(`Launching ${symbol} through four.meme's contracts, and trading it…`); }
      if (what === 'opened') {
        write(line, `${v.symbol} is launched: OpenFour made the token, buyers put in 18 BNB, and it moved to PancakeSwap.`, `Token ${short(v.token)}, its royalty vault ${short(v.vault)}`);
        step(`${v.trades} trades pay ${bnb(v.pot)} of royalty into the vault, through OpenFour's own ForwardVault.`);
        step('Eight holders lock tokens for two seats each. One asks for a third. Refused: “too many seats”.', 'Somebody with many wallets could still take more. That costs more, and everybody can see it.');
        line = step('Your browser seals 9 ballots, each with a proof that it comes from a holder…');
      }
      if (what === 'sealed') write(line, v.done < v.of ? `Your browser seals 9 ballots, each with a proof that it comes from a holder: ${v.done} of ${v.of}…` : 'Nine ballots are sealed. None of them says who cast it.', `All the chain sees of yours: 0x${v.first.u[0].toString(16).slice(0, 12)}…, ${v.first.c}`);
      if (what === 'sealed' && v.done === v.of) line = step('Voting, waiting for the deadline, counting…');
    } });
    write(line, `You try to vote a second time. Refused: “${r.twice}”.`);
    await pause(0.9);
    step(`The deadline passes, and drand's key number ${big(r.drandRound)} opens all nine.`, 'The key before it was tried too, and the contract refused it.');
    await pause(0.9);
    step('A cheat brings the count first, and lies about your ballot.');
    host('Somebody is lying about your vote. Watch this.');
    await pause(1.3);
    step(`Caught: the contract opened your ballot itself, for ${big(r.caught)} gas. The cheat loses ${bnb(r.bond)}.`, 'Half goes to whoever caught it, half into the pot.');
    await pause(1.1);
    $('steps').lastChild.className = 'done';
    const end = [`The vote says keep, so the pot stays: ${bnb(r.potLeft)} for the next round.`, `${bnb(r.amount)} go to buying ${symbol} back. The first slice has just burned ${big(Number(r.burned) / 1e18)} ${symbol}.`,
      `${bnb(r.amount)} are shared out among the holders of ${symbol}.`, `${bnb(r.amount)} go to the community wallet.`][r.option];
    $('result').replaceChildren(element('h2', `${symbol}: ${OPTIONS[r.option]}`), ...bars(r.counts, r.option), element('p', end, 'big'),
      element('p', `And ${bnb(r.creator)} to you, its creator: the quarter that you set at the launch. You get it only because the holders voted.`),
      element('p', `${r.calls} steps, ${big(r.gas / 1e6)} million gas, on BNB Chain as it was at block ${big(today.base.number)}. Nothing was sent. Only the holders' vote could move the money.`));
    $('result').hidden = $('save').hidden = $('how').hidden = false;
    host(r.option === option ? 'Your ballot decided, and no ballot says that it is yours.' : 'The holders have spoken.');
  } catch (error) {
    write(line, 'This did not work just now. Nothing is lost: please try again in a minute.', String(error.message).slice(0, 160));
    host('The chain is busy. Even I have a longer fuse than that.', true);
  }
  $('again').hidden = false;
  running = false;
}

$('options').append(...OPTIONS.map((name, i) => {
  const button = element('button', name);
  button.type = 'button';
  button.append(element('small', HINTS[i]));
  button.onclick = () => play(i);
  return button;
}));
$('again').onclick = () => { $('play').hidden = true; $('pick').hidden = false; host('Eight other holders vote too, two for each choice. So yours decides.'); $('coin').focus(); };
$('save').onclick = () => {
  const a = element('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_simulateV1', params: today.params })], { type: 'application/json' }));
  a.download = 'slow-fuse-on-bnb-chain.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

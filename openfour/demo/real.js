import record from './round.json';
import { ballotId, context, fetchSignature, read } from '../lib/seal.js';

const OPTIONS = ['Keep it', 'Buy and burn', 'Pay holders', 'Community'];
const NODES = ['https://bsc-testnet-rpc.publicnode.com', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 'https://bsc-testnet.drpc.org'];
const EXPLORER = 'https://testnet.bscscan.com';
const $ = (id) => document.getElementById(id);
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const millions = (weight) => `${Number(weight / 10n ** 18n) / 1e6} M`;

function element(tag, text, className) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
}
function link(text, path) {
  const a = element('a', text);
  a.href = `${EXPLORER}/${path}`;
  return a;
}

/** The words that the vault answers to a call. */
async function ask(data) {
  let failure;
  for (const node of NODES) {
    try {
      const answer = await fetch(node, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: record.vault, data }, 'latest'] }),
      });
      const { result } = await answer.json();
      if (!result || result === '0x') throw new Error('no answer');
      return result.slice(2).match(/.{64}/g).map((w) => BigInt(`0x${w}`));
    } catch (error) { failure = error; }
  }
  throw failure;
}

function show(results = []) {
  $('ballots').replaceChildren(...record.ballots.map((b, i) => {
    const r = results[i];
    const li = element('li', undefined, r ? 'opened' : '');
    li.append(element('b', `${b.name}, ${millions(BigInt(b.weight))} tokens`), element('span', r ? OPTIONS[r.option] : 'sealed', 'choice'));
    const small = element('small', r ? 'Same fingerprint as on the chain. Opened in your browser. ' : 'The ballot: ');
    if (!r) small.append(element('code', `${BigInt(b.u[0]).toString(16).slice(0, 18)}… ${b.c} `));
    small.append(link('Its vote', `tx/${b.tx}`));
    if (b.note) small.append(` · ${b.note}`);
    li.append(small);
    return li;
  }));
}

async function check() {
  $('check').disabled = true;
  $('result').hidden = true;
  show();
  try {
    $('status').textContent = 'Asking drand for the key, and the chain for the ballots…';
    const [signature, round, ...votes] = await Promise.all([
      fetchSignature(record.drandRound),
      ask(`0x8f1327c0${word(record.n)}`), // getRound(n)
      ...record.ballots.map((b) => ask(`0xd23254b4${word(record.n)}${word(b.voter)}`)), // votes(n, voter)
    ]);
    if (round[0] !== BigInt(record.drandRound)) throw new Error('The chain names another drand round.');
    if (round[10] !== signature[0] || round[11] !== signature[1]) throw new Error('The contract used another key than drand published.');
    const counts = [0n, 0n, 0n, 0n];
    const results = [];
    for (const [i, b] of record.ballots.entries()) {
      if (votes[i][0] !== BigInt(ballotId(b))) throw new Error(`The ballot of ${b.name} is not the one on the chain.`);
      const ballot = { u: b.u.map(BigInt), c: b.c };
      const option = read(ballot, signature, context({ chainId: record.chainId, vault: record.vault, n: record.n, voter: b.voter }));
      counts[option] += BigInt(b.weight);
      results.push({ option });
      $('status').textContent = `Opened ${i + 1} of ${record.ballots.length}`;
      show(results);
      await new Promise((done) => setTimeout(done, 60));
    }
    const chain = round.slice(6, 10);
    if (round[5] !== counts.reduce((a, b) => a + b)) throw new Error('The chain counted other weights.');
    if (counts.some((w, i) => w !== chain[i])) throw new Error('Your count and the chain’s count differ.');
    finish(counts);
    $('status').textContent = '';
  } catch (error) {
    $('status').textContent = `Not confirmed. ${error.message}`;
  }
  $('check').disabled = false;
}

function finish(counts) {
  const most = counts.reduce((a, b) => (a > b ? a : b));
  const all = counts.reduce((a, b) => a + b);
  const box = $('result');
  box.replaceChildren(element('h2', 'Your count is the chain’s count.'));
  counts.forEach((w, i) => {
    const bar = element('div', undefined, w === most ? 'bar win' : 'bar');
    const line = element('i');
    line.style.width = `${Number(100n * w / all)}%`;
    bar.append(element('span', OPTIONS[i]), line, element('span', millions(w)));
    box.append(bar);
  });
  const p = element('p', `${OPTIONS[counts.indexOf(most)]} won. The vault then bought back and burned ${Math.round(Number(record.burned)).toLocaleString('en')} tokens. `);
  p.style.marginTop = '12px';
  p.append(link('See it', `tx/${record.steps.at(-1).hash}`));
  box.append(p);
  box.hidden = false;
}

$('intro').append(`On ${record.date} a Slow Fuse round ran on BNB testnet, with a token made by OpenFour’s own code. `,
  'The eight voters were wallets of ours, following a script. Two of them belong to “Sly”, who bet on both sides and hoped to open only one. ',
  link('The vault', `address/${record.vault}`), ' · ', link('The token', `token/${record.token}`));
$('steps').append(...record.steps.map((s) => { const li = element('li'); li.append(link(s.name, `tx/${s.hash}`), ` ${s.gas.toLocaleString('en')} gas`); return li; }));
$('check').onclick = check;
show();

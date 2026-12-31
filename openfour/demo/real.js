import record from './round.json';
import { ballotId, context, fetchSignature, read } from '../lib/seal.js';
import { $, OPTIONS, bars, element, getRound, getVote, link, millions } from './common.js';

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
      getRound(record.vault, record.n),
      ...record.ballots.map((b) => getVote(record.vault, record.n, b.voter)),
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
  const box = $('result');
  box.replaceChildren(element('h2', 'Your count is the chain’s count.'));
  box.append(...bars(counts, counts.indexOf(most)));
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

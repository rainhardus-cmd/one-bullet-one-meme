// A real ballot in a real round on BNB testnet. The robot lends the tokens and passes on what is signed here.
import { seal, read, context, ballotId, roundAt, fetchSignature, isBeacon } from '../lib/seal.js';
import { newWallet, ballotTransactions } from '../lib/wallet.js';
import { $, LIVE, OPTIONS, bars, element, getRound, getSettled, getVote, link, millions, sleep } from './common.js';

const ROBOT = 'https://dudebomb-live-vote.rainhard-us.workers.dev';
const HINTS = ['save it for the next vote', 'buy the token and destroy it', 'share it among all holders', 'send it to the community wallet'];
const { chainId, vault } = LIVE;
const STEPS = ['Find a round', 'Seal the ballot in this browser', 'Borrow test tokens', 'Put the ballot on the chain'];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function robot(path, body) {
  for (let i = 0; ; i++) {
    try {
      const answer = await fetch(ROBOT + path, { signal: AbortSignal.timeout(15000), ...(body && { method: 'POST', body: JSON.stringify(body) }) });
      const out = await answer.json();
      if (answer.ok) return out;
      // 502: the robot itself got no answer from the chain. Everything else is its decision.
      throw Object.assign(new Error(out.error), { told: answer.status !== 502 });
    } catch (error) {
      if (error.told || i === 3) throw error;
      await sleep(1.5);
    }
  }
}

let info; // the robot's last status
let ahead = 0; // the chain's clock minus ours
let watching = 0; // which watch() is the current one
const now = () => Date.now() / 1000 + ahead;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const at = (time) => new Date((time - ahead) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const mine = () => { const m = /^#(\d+)-(0x[0-9a-f]{40})$/.exec(location.hash); return m && { n: Number(m[1]), address: m[2] }; };

async function status() {
  info = await robot('/status');
  ahead = info.now - Date.now() / 1000;
  return info;
}

/** The drand round that the vault itself will wait for. */
async function timer(n) {
  for (let i = 0; i < 8; i++) {
    const round = await getRound(vault, n).catch(() => null); // a node can be a moment behind
    if (round?.[0] && round[3] === 0n && round[10] === 0n && Number(round[1]) > now()) return Number(round[0]);
    await sleep(1);
  }
  throw new Error('The chain does not show this round.');
}

function step(i, more) {
  $('steps').hidden = false;
  $('steps').replaceChildren(...STEPS.map((text, k) => {
    const li = element('li', text, k < i ? 'done' : k === i ? 'now' : '');
    if (k === i && more) li.append(element('small', more));
    return li;
  }));
}

async function vote(option) {
  $('pick').hidden = $('past').hidden = $('result').hidden = $('ballots').hidden = true;
  $('now').textContent = '';
  try {
    step(0);
    await status();
    if (info.phase === 'idle') {
      step(0, 'None is running, so yours starts one. A few seconds.');
      await robot('/start', {});
      for (let i = 0; info.phase !== 'voting'; i++) {
        if (i > 30) throw new Error('The round did not start.');
        await sleep(1.5);
        await status();
      }
    }
    if (!info.open) throw Object.assign(new Error(info.reason ?? 'This round has just closed.'), { told: true });
    step(1);
    await sleep(0.05);
    const { n } = info.round;
    const drandRound = await timer(n); // from the chain, not from the robot
    const wallet = newWallet();
    const ballot = seal(option, drandRound, context({ chainId, vault, n, voter: wallet.address }));
    option = undefined; // from here on, even this page has to wait for drand
    const signed = ballotTransactions(wallet, ballot, { ...LIVE, robot: info.robot, weight: info.weight, gasPrice: info.price });
    wallet.key.fill(0); // four signatures, and the key is gone
    step(2);
    // No answer is not a no: then ask whether the ballot arrived.
    await robot('/vote', { address: wallet.address, n, raws: signed.map((t) => t.raw) }).catch((error) => { if (error.told) throw error; });
    location.hash = `${n}-${wallet.address}`;
    for (let i = 0; i < 60; i++) {
      const g = await robot(`/guest?a=${wallet.address}`).catch((error) => { if (error.told) throw error; return {}; });
      if (g.state === 'failed') throw new Error(g.note ?? 'The ballot did not arrive.');
      if (g.state === 'voted') { step(4); break; }
      if (g.state === 'funded' || g.state === 'sent') step(3);
      await sleep(1);
    }
    watch(); // shows the ballot only once it is on the chain
  } catch (error) {
    $('steps').hidden = true;
    history.replaceState(null, '', location.pathname);
    await home(error.told ? error.message : `That did not work. ${error.message} Try again.`);
  }
}

const names = (ballots) => { const me = mine(); let k = 0; return ballots.map((b) => (me && b.voter === me.address ? 'You' : `Voter ${++k}`)); };

function show(record, opened = []) {
  $('ballots').hidden = !record.ballots.length;
  const name = names(record.ballots);
  $('ballots').replaceChildren(...record.ballots.map((b, i) => {
    const option = opened[i];
    const li = element('li', undefined, [name[i] === 'You' && 'you', option !== undefined && 'opened'].filter(Boolean).join(' '));
    li.append(element('b', `${name[i]}, ${millions(b.weight)} tokens`), element('span', option === undefined ? 'sealed' : OPTIONS[option], 'choice'));
    const small = element('small', option === undefined ? 'What everyone can see: ' : 'Same as on the chain. Opened in your browser. ');
    if (option === undefined) small.append(element('code', `${BigInt(b.u[0]).toString(16).slice(0, 18)}… ${b.c} `));
    small.append(link('Its vote', `tx/${b.tx}`));
    if (b.openTx) small.append(' · ', link('Its opening', `tx/${b.openTx}`));
    li.append(small);
    return li;
  }));
}

/** Check every ballot against the chain and open it with drand's key. Trusts the robot for nothing. */
async function open(record) {
  if (new Set(record.ballots.map((b) => b.voter)).size !== record.ballots.length) throw new Error('A voter appears twice.');
  const [signature, round, ...votes] = await Promise.all([
    fetchSignature(record.drandRound), getRound(vault, record.n), ...record.ballots.map((b) => getVote(vault, record.n, b.voter)),
  ]);
  if (round[0] !== BigInt(record.drandRound)) throw new Error('The chain names another drand round.');
  const counts = [0n, 0n, 0n, 0n];
  const options = [];
  for (const [i, b] of record.ballots.entries()) {
    const ballot = { u: b.u.map(BigInt), c: b.c };
    // the vault clears a ballot's weight when it opens it
    if (votes[i][0] !== BigInt(ballotId(ballot)) || (votes[i][1] && votes[i][1] !== BigInt(b.weight))) throw new Error('A ballot is not the one on the chain.');
    const option = read(ballot, signature, context({ chainId, vault, n: record.n, voter: b.voter }));
    counts[option] += BigInt(b.weight);
    options.push(option);
    show(record, options);
    await sleep(calm ? 0 : 0.25);
  }
  if (round[5] !== counts.reduce((a, b) => a + b)) throw new Error('A ballot is missing from this page.');
  return { counts, options };
}

function finish(record, { counts, options }, chain, end) {
  const box = $('result');
  const me = names(record.ballots).indexOf('You');
  const settled = chain[3] === 1n;
  const same = settled && counts.every((w, i) => w === chain[6 + i]);
  const top = counts.reduce((a, b) => (a > b ? a : b));
  box.replaceChildren(element('h2', me >= 0 ? `Your ballot said: ${OPTIONS[options[me]]}.` : record.ballots.length ? 'Every ballot opened.' : 'Nobody voted in this round.'));
  if (me >= 0) box.append(element('p', `Nobody asked you for a key. It opened by itself${same ? ', and it counted' : ''}.`));
  if (record.ballots.length) box.append(...bars(counts, end ? end.option : counts.indexOf(top)));
  const p = element('p');
  p.style.marginTop = '12px';
  if (!settled) p.append('Your browser is done. Now the same ballots are being opened in the contract…');
  else {
    const bnb = `${(Number(end?.amount ?? 0) / 1e18).toFixed(4)} test BNB`;
    if (record.ballots.length) p.append(same ? 'The contract counted the same. ' : 'The contract settled before it had opened every ballot. ');
    if (counts.filter((w) => w === top && w).length > 1 && chain[5] >= chain[4]) p.append('A tie: drand’s signature decided it. ');
    if (!end) p.append('It is settled, but the robot has lost its receipt.');
    else p.append(`Result: ${OPTIONS[end.option]}. `, end.option === 0 ? 'The pot stays for the next round. ' : !end.done ? 'The payment did not work, so the pot stays. '
      : end.option === 1 ? `${bnb} will buy the token back and burn it. ` : `${bnb} went to ${end.option === 2 ? 'all holders' : 'the community wallet'}. `);
    if (record.tx.settle) p.append(link('See it on the chain', `tx/${record.tx.settle}`));
    if (end?.option === 1 && end.done) p.append(' · ', record.tx.burn ? link('The first buy-back', `tx/${record.tx.burn}`) : 'The robot tries the first buy-back about half an hour after the vote.');
  }
  box.append(p);
  box.hidden = false;
}

/** Follow one round to its end. */
async function watch(n = mine()?.n) {
  const id = ++watching;
  const live = () => id === watching;
  $('pick').hidden = $('past').hidden = $('result').hidden = true;
  const me = mine()?.address;
  $('now').textContent = `Round ${n}`;
  let record;
  let result;
  let shown = '';
  for (let last = 0; live();) {
    if (Date.now() - last > (record && now() < record.openFrom ? 8000 : 2500)) {
      last = Date.now();
      try {
        if (!info) await status();
        record = await robot(`/round?n=${n}`);
      } catch (error) {
        if (error.told) { history.replaceState(null, '', location.pathname); return home(error.message); }
        if (!record) $('now').textContent = 'The robot does not answer. Still trying.';
      }
      if (!live()) return;
      if (record && !result) show(record);
      if (record?.ballots.some((b) => b.voter === me) && !$('steps').hidden) step(4);
    }
    if (record && now() < record.openFrom) {
      const left = record.openFrom - now();
      $('wait').hidden = false;
      $('leave').hidden = $('copy').hidden = !mine();
      $('rope').style.width = `${Math.min(100, left / 9)}%`; // 15 minutes at most
      $('status').textContent = now() < record.closeAt
        ? `${!me || record.ballots.some((b) => b.voter === me) ? 'All sealed.' : 'Your ballot is not on the chain yet.'} The key comes in ${clock(left)}, at ${at(record.openFrom)}.` : `Voting is over. The key comes in ${clock(left)}.`;
      document.title = `${clock(left)} · Slow Fuse`;
    } else if (record) {
      $('wait').hidden = $('steps').hidden = true;
      document.title = 'Slow Fuse: cast a real ballot';
      const state = `${record.state} ${record.tx.burn}`;
      try {
        if (!result) { $('now').textContent = 'drand’s key is out. Opening every ballot.'; result = { ...await open(record), ballots: record.ballots }; }
        if (!live()) return;
        if (state !== shown) {
          const chain = await getRound(vault, n);
          const end = record.tx.settle && await getSettled(vault, n, record.tx.settle);
          record.ballots = result.ballots.map((b) => ({ ...b, openTx: record.ballots.find((x) => x.voter === b.voter)?.openTx })); // the ones that were checked
          if (!live()) return;
          show(record, result.options);
          finish(record, result, chain, end);
          shown = state;
          $('now').textContent = `Round ${n}`;
        }
        if (record.state !== 'running') { $('again').hidden = false; return; }
      } catch (error) { if (live()) $('now').textContent = `Not confirmed yet. ${error.message}`; await sleep(2); }
    }
    await sleep(calm ? 1 : 0.25);
  }
}

$('peek').onclick = async () => {
  $('peek').disabled = true;
  const newest = roundAt(now()) - 2;
  const { drandRound } = await robot(`/round?n=${mine()?.n ?? info.round.n}`).catch(() => ({}));
  try {
    const signature = await fetchSignature(newest);
    $('reply').textContent = !drandRound ? 'The robot does not answer.' : isBeacon(drandRound, signature) ? 'It opened early. That should not happen.'
      : `No. They need drand’s key for round ${drandRound}, and drand is only at about ${newest}. That key does not exist yet.`;
  } catch { $('reply').textContent = 'drand did not answer. Without its key nobody can open them.'; }
  $('peek').disabled = false;
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Copy it from the address bar'; }
};
$('again').onclick = () => { history.replaceState(null, '', location.pathname); $('again').hidden = $('result').hidden = $('ballots').hidden = true; home(); };

/** The first screen. */
async function home(message) {
  const id = ++watching;
  $('wait').hidden = $('steps').hidden = $('again').hidden = true;
  $('reply').textContent = '';
  $('copy').textContent = 'Copy my link';
  for (let first = true; id === watching; first = false) {
    try {
      await status();
      if (id !== watching) return;
      const r = info.round;
      const text = info.phase === 'closing' ? (now() < r.openFrom ? `Round ${r.n} takes no more ballots and opens in ${clock(r.openFrom - now())}. After that you can start the next one.` : `Round ${r.n} is being counted. Then you can start the next one.`)
        : !info.open ? `${info.reason} The demo and the recorded round always work.`
          : info.phase === 'voting' ? `Round ${r.n} is open for another ${clock(r.closeAt - now())}. It opens at ${at(r.openFrom)}.`
            : 'No round is running. Your ballot starts one, and the result comes about 15 minutes later.';
      $('now').textContent = message ? `${message} ${text}` : text;
      $('pick').hidden = !info.open;
      if (info.phase === 'closing') { const record = await robot(`/round?n=${r.n}`).catch(() => null); if (record && id === watching) show(record); } else if (!message) $('ballots').hidden = true;
      if (first) recent();
    } catch {
      if (id !== watching) return;
      $('pick').hidden = true;
      $('now').textContent = 'The robot does not answer right now. The demo and the recorded round always work.';
    }
    await sleep(info?.phase === 'closing' ? 4 : 20);
  }
}

async function recent() {
  const { rounds } = await robot('/recent').catch(() => ({ rounds: [] }));
  if (!rounds.length || $('pick').hidden === true && $('steps').hidden === false) return;
  $('past').hidden = false;
  $('rounds').replaceChildren(...rounds.map((r) => {
    const li = element('li');
    const a = element('a', `Round ${r.n}`);
    a.href = `#${r.n}`;
    li.append(a, `, ${new Date(r.openFrom * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}: ${r.ballots.length} ballot${r.ballots.length > 1 ? 's' : ''}, ${OPTIONS[r.option].toLowerCase()}`);
    return li;
  }));
}

$('options').append(...OPTIONS.map((name, i) => {
  const b = element('button', name);
  b.type = 'button';
  b.append(element('small', HINTS[i]));
  b.onclick = () => { ++watching; vote(i); };
  return b;
}));
function route() {
  const old = /^#(\d+)$/.exec(location.hash);
  if (mine()) watch(); else if (old) watch(Number(old[1])); else home();
}
addEventListener('hashchange', () => { if (!$('steps').hidden && mine()) return; route(); });
route();

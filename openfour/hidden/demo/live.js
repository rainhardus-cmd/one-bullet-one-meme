// A real ballot in a real round on BNB testnet, and it does not say from which seat it came.
// The seat's secret stays in this browser. The robot pays for the seat and carries the ballot.
import { read, context, ballotId, roundAt, roundTime, fetchSignature } from '../lib/seal.js';
import { seat, tree, ballot, nullifierOf } from '../lib/seat.js';
import { $, LIVE, OPTIONS, bars, element, getBallots, getNewest, getRoot, getRound, getSeats, getSettled, getTime, link, packBallot, sleep, unpackBallot, voteData } from './common.js';
import { host } from '../../demo/host.js';

const ROBOT = 'https://dudebomb-live-vote.rainhard-us.workers.dev';
const HINTS = ['save it for the next vote', 'buy the token and destroy it', 'share it among all holders', 'send it to the community wallet'];
const { chainId, vault, ours } = LIVE;
const STEPS = ['Take a seat', 'Wait until the seats are fixed', 'Seal the ballot and prove the seat, in this browser', 'Put the ballot on the chain'];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const files = { wasm: new URL('./semaphore-12.wasm', location.href).href, zkey: new URL('./semaphore-12.zkey', location.href).href };

async function robot(path, body, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const answer = await fetch(ROBOT + path, { signal: AbortSignal.timeout(15000), ...(body && { method: 'POST', body: JSON.stringify(body) }) });
      const out = await answer.json();
      if (answer.ok) return out;
      // 502: the robot itself got no answer from the chain. Everything else is its decision.
      throw Object.assign(new Error(out.error), { told: answer.status !== 502 });
    } catch (error) {
      if (error.told || i === tries) throw error;
      await sleep(1.5);
    }
  }
}

const toRobot = ({ n, u, c, nullifier, proof }) => robot('/vote', { n, u: u.map(String), c, nullifier: String(nullifier), proof: proof.map(String) });

let info; // the robot's last status
let ahead = 0; // the chain's clock minus ours
let task = 0; // what the page is doing now: a newer task ends the older one
const now = () => Date.now() / 1000 + ahead;
const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const at = (time) => new Date((time - ahead) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const wanted = () => Number(/^#(\d+)$/.exec(location.hash)?.[1] ?? 0);

async function status() {
  info = await robot('/status');
  await setClock();
  return info;
}
/** From the chain: a robot with a wrong clock could make this page seal for a key that is already out. */
const setClock = async () => { ahead = await getTime() - Date.now() / 1000; };

/** The seat of this browser. Its secret is a test seat's: it can vote, and nothing else. */
const KEPT = `slow-fuse-seat-${vault.toLowerCase()}`;
let own;
function mine(make) {
  if (!own) {
    let secret;
    try { secret = localStorage.getItem(KEPT); } catch { /* private window: the seat lives as long as the page */ }
    if (!secret && !make) return null;
    own = seat(secret ?? undefined);
    try { localStorage.setItem(KEPT, own.secret); } catch { /* the same */ }
  }
  return own;
}
const myNullifier = (n) => (mine() ? nullifierOf(mine(), { chainId, vault, n }) : null);

function step(i, more) {
  $('steps').hidden = false;
  $('steps').replaceChildren(...STEPS.map((text, k) => {
    const li = element('li', text, k < i ? 'done' : k === i ? 'now' : '');
    if (k === i && more) li.append(element('small', more));
    return li;
  }));
}

async function vote(option) {
  const id = ++task;
  const live = () => id === task;
  $('pick').hidden = $('past').hidden = $('result').hidden = $('ballots').hidden = true;
  $('now').textContent = `Your choice: ${OPTIONS[option]}. Only this page knows it. ` + 'Keep this page open until your ballot is on its way: about a minute, or a few if a round is being counted.';
  try {
    step(0);
    const me = mine(true);
    let asked = 0;
    let round;
    let commitments;
    while (live()) {
      await status();
      const r = info.round;
      if (!info.open && !['joining', 'voting'].includes(info.phase)) throw Object.assign(new Error(info.reason), { told: true });
      // the robot only helps to wait: the vault itself says which round votes, on which seats and until when
      const newest = await getNewest(vault);
      commitments = await getSeats(vault);
      const seated = commitments.includes(me.commitment);
      if (newest.frozen && seated) {
        // all ballots of the round, and the comparison is made here: nobody is asked about mine
        const sofar = (await robot(`/round?n=${newest.n}`).catch(() => null))?.ballots ?? [];
        if (sofar.some((b) => b.nullifier === String(myNullifier(newest.n)))) { history.replaceState(null, '', `#${newest.n}`); return watch(newest.n); }
        round = { ...await getRound(vault, newest.n), n: newest.n };
        const ahead15 = now() + 15;
        if (!round.settled && !round.lit && ahead15 < round.closeAt && ahead15 < roundTime(round.drandRound) && tree(commitments).root === await getRoot(vault)) break;
      }
      const soon = info.phase === 'joining';
      if (!(seated && (soon || newest.frozen)) && Date.now() - asked > 90_000) {
        // a seat that is already there is not named again: the robot would see it next to the ballot
        const answer = await robot(seated ? '/start' : '/join', seated ? {} : { commitment: String(me.commitment) });
        if (answer.state === 'failed') throw new Error('The robot could not pay for a seat.');
        asked = Date.now();
      }
      if (!seated) step(0, info.phase === 'voting' ? `Round ${r.n} is voting, and its seats are fixed. Yours comes right after, in about ${clock(r.closeAt + 10 - now())}.` : 'The robot pays for it with test tokens.');
      else if (soon) step(1, `Your seat is one of ${info.seats}. Voting starts in ${clock(r.freezeAt - now())}.`);
      else if (info.phase === 'idle') step(1, 'Your seat is ready, and the robot is starting a round.');
      else if (newest.frozen) step(1, 'Voting is open. Checking the seats.');
      else step(1, `Round ${r.n} is being counted. The next one starts in about ${clock(r.openFrom + 200 - now())}.`);
      await sleep(soon && seated ? Math.min(2, Math.max(0.5, r.freezeAt - now())) : 1.5);
    }
    if (!live()) return;
    step(2, 'A few seconds.');
    await sleep(0.05);
    const { n } = round;
    const b = await ballot({ mine: me, option, commitments, drandRound: round.drandRound, where: { chainId, vault, n }, files });
    option = undefined;
    step(3);
    const byRobot = () => toRobot({ n, u: b.u, c: b.c, nullifier: b.nullifier, proof: [...b.proof.a, ...b.proof.b.flat(), ...b.proof.c] }).then(() => null, (error) => error); // no answer is not a no, and a no to a second try neither: the chain decides
    const fingerprint = ballotId(b); // looked for in the whole list: a question about one ballot would tell the node that it is mine
    let refusal;
    let waited = 0;
    const carry = async () => { refusal = undefined; waited = 0; refusal = await byRobot(); };
    if ($('self').checked) offer(n, b, carry); else await carry();
    while (live()) {
      if ((await getBallots(vault, n).catch(() => [])).includes(fingerprint)) break;
      if (refusal?.told && waited > 4) throw refusal;
      if ($('send').hidden) { if (++waited > 60) throw new Error('The ballot did not arrive.'); }
      else if (now() > round.closeAt + 5) throw Object.assign(new Error('Voting closed before your ballot arrived. Your seat is kept for the next round.'), { told: true });
      else $('send-left').textContent = clock(round.closeAt - now());
      await sleep(1);
    }
    if (!live()) return;
    $('send').hidden = true;
    step(4);
    history.replaceState(null, '', `#${n}`);
    watch(n);
  } catch (error) {
    if (!live()) return;
    $('steps').hidden = $('send').hidden = true;
    await home(error.told ? error.message : `That did not work. ${error.message} Try again.`);
  }
}

/** For whoever does not want the robot to see seat and ballot together: the ballot goes out from another device, or from any wallet. */
function offer(n, ballot, carry) {
  const data = voteData(n, ballot), wallet = window.ethereum, note = (text) => { $('send-note').textContent = text; };
  note('');
  $('send-wallet').hidden = !wallet;
  $('send-data').textContent = data;
  $('send').hidden = false;
  $('send-link').onclick = async () => {
    const url = `${location.origin}${location.pathname}#send=${packBallot(n, ballot)}`;
    try { await navigator.clipboard.writeText(url); note('Copied. Open it on a device in another network, or give it to a friend. Whoever opens it can send your ballot, but cannot read or change it. Keep this page open.'); }
    catch { $('send-data').textContent = url; note('Your browser does not allow copying. The link is below, under “The data”.'); }
  };
  $('send-wallet').onclick = async () => {
    try {
      const [from] = await wallet.request({ method: 'eth_requestAccounts' });
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] });
      if (Number(await wallet.request({ method: 'eth_chainId' })) !== chainId) throw new Error('The wallet is not on BNB testnet.');
      note('Look at your wallet.');
      await wallet.request({ method: 'eth_sendTransaction', params: [{ from, to: vault, data, value: '0x0', gas: '0xaae60' }] });
      note('Sent. Waiting for the chain.');
    } catch (error) { note(`Not sent. ${error.message ?? 'The wallet refused.'}`); }
  };
  $('send-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(`cast send ${vault} ${data} --rpc-url https://bsc-testnet-rpc.publicnode.com --legacy --gas-price 100000000 --gas-limit 700000 --interactive`); note('Copied. It asks for your key on your own computer.'); }
    catch { note('Your browser does not allow copying. The data is below.'); }
  };
  $('send-robot').onclick = () => { $('send').hidden = true; carry(); };
}

/** Somebody brings a sealed ballot on a link: this browser only hands it on. It asks for nothing else, and keeps nothing. */
async function bring(text) {
  const id = ++task, live = () => id === task;
  for (const part of ['pick', 'past', 'result', 'ballots', 'send', 'steps', 'wait', 'again']) $(part).hidden = true;
  $('bring').hidden = $('bring-send').hidden = false;
  host('A sealed ballot? I carry those. I never look inside. I can’t.');
  const note = (words) => { $('bring-note').textContent = words; };
  let sealed;
  try { sealed = unpackBallot(text); } catch { $('now').textContent = 'This link is not complete. Copy it again.'; $('bring').hidden = true; return; }
  const { n } = sealed, fingerprint = ballotId(sealed);
  $('now').textContent = `A sealed ballot for round ${n}.`;
  note('');
  let sent = false, refusal;
  $('bring-send').onclick = async () => {
    $('bring-send').hidden = sent = true;
    note('On its way…');
    refusal = await toRobot(sealed).then(() => null, (error) => error);
  };
  while (live()) {
    try {
      const { closeAt } = await getRound(vault, n);
      if (sent && (await getBallots(vault, n)).includes(fingerprint)) {
        note('It is on the chain. You still do not know what it says. In a few minutes everybody will.');
        $('bring-left').textContent = 'Delivered';
        $('bring-look').href = `#${n}`;
        $('bring-look').hidden = false;
        return;
      }
      if (refusal?.told) { note(refusal.message); return; }
      await setClock();
      $('bring-left').textContent = now() < closeAt ? `Send it in ${clock(closeAt - now())}` : 'Too late';
      if (now() > closeAt) { $('bring-send').hidden = true; note('This round takes no more ballots.'); return; }
    } catch { note('The chain did not answer. Still trying.'); }
    await sleep(sent ? 1 : 2);
  }
}

function show(record, opened = []) {
  const me = String(myNullifier(record.n) ?? '');
  $('ballots').hidden = !record.ballots.length;
  $('ballots').replaceChildren(...record.ballots.map((b, i) => {
    const option = opened[i];
    const you = b.nullifier === me;
    const li = element('li', undefined, [you && 'you', option !== undefined && 'opened'].filter(Boolean).join(' '));
    li.append(element('b', `Ballot ${i + 1}${you ? ', yours' : ''}`), element('span', option === undefined ? 'sealed' : OPTIONS[option], 'choice'));
    const small = element('small', `From one of ${record.seats ?? 'the'} seats. ${you ? 'Only this browser knows it is yours. ' : 'It does not say which. '}`);
    if (option === undefined) small.append(element('code', `${BigInt(b.u[0]).toString(16).slice(0, 18)}… `));
    small.append(link('On the chain', `tx/${b.tx}`));
    li.append(small);
    return li;
  }));
}

/** Check every ballot against the chain and open it with drand's key. Trusts the robot for nothing. */
async function open(record) {
  const round = await getRound(vault, record.n);
  const [signature, kept] = await Promise.all([fetchSignature(round.drandRound), getBallots(vault, record.n)]);
  if (kept.length !== record.ballots.length) throw new Error('A ballot is missing from this page.');
  const counts = [0, 0, 0, 0];
  const options = [];
  for (const [i, b] of record.ballots.entries()) {
    const sealed = { u: b.u.map(BigInt), c: b.c, nullifier: BigInt(b.nullifier) };
    if (kept[i] !== ballotId(sealed)) throw new Error('A ballot is not the one on the chain.');
    const option = read(sealed, signature, context({ chainId, vault, n: record.n, nullifier: sealed.nullifier }));
    counts[option]++;
    options.push(option);
    show(record, options);
    await sleep(calm ? 0 : 0.25);
  }
  return { counts, options };
}

function finish(record, { counts, options }, end) {
  const box = $('result');
  const me = record.ballots.findIndex((b) => b.nullifier === String(myNullifier(record.n) ?? ''));
  const top = Math.max(...counts);
  const voted = record.ballots.length;
  box.replaceChildren(element('h2', me >= 0 ? `Your ballot said: ${OPTIONS[options[me]]}.` : voted ? 'Every ballot opened.' : 'Nobody voted in this round.'));
  if (me >= 0) {
    const of = record.seats ? `${record.seats} seats` : 'all seats';
    box.append(element('p', voted < 5 ? `It opened by itself, and it counted. But only ${voted} ballot${voted > 1 ? 's were' : ' was'} cast in this round, and the time it arrived is public. Which of ${of} it came from stays hidden, but the first ${ours} of them are ours. Whoever knows that you were here can guess the rest.`
      : `It opened by itself, and it counted. Everyone can read what it says. The ballot does not say that it was you: it came from one of ${of}.`));
  }
  if (voted) box.append(...bars(counts, end ? end.option : counts.indexOf(top)));
  const p = element('p');
  p.style.marginTop = '12px';
  if (!end) p.append(record.tx.claim ? 'This count now stands on the chain. For three minutes anyone may prove it wrong, then it decides. ' : 'Your browser is done. The robot is putting the count on the chain… ');
  else {
    const bnb = `${(Number(end.amount) / 1e18).toFixed(4)} test BNB`;
    if (counts.filter((w) => w === top && w).length > 1) p.append('A tie: drand’s signature decided it. ');
    p.append(`Result: ${OPTIONS[end.option]}. `, end.option === 0 ? 'The pot stays for the next round. ' : !end.done ? 'The payment did not work, so the pot stays. '
      : end.option === 1 ? `${bnb} will buy the token back and burn it. ` : `${bnb} went to ${end.option === 2 ? 'all holders' : 'the community wallet'}. `);
    p.append(link('See it on the chain', `tx/${record.tx.settle}`));
    if (end.option === 1 && end.done) p.append(' · ', record.tx.burn ? link('The first buy-back', `tx/${record.tx.burn}`) : 'The robot tries the first buy-back about half an hour after the vote.');
  }
  if (!end && record.tx.claim) p.append(link('See the count', `tx/${record.tx.claim}`));
  if (record.tx.refute) p.append(' · ', link('A wrong count was refuted here', `tx/${record.tx.refute}`));
  box.append(p);
  box.hidden = false;
}

/** Follow one round to its end. */
async function watch(n) {
  $('bring').hidden = true;
  const id = ++task;
  const live = () => id === task;
  $('pick').hidden = $('past').hidden = $('result').hidden = $('send').hidden = true;
  $('now').textContent = `Round ${n}`;
  let record;
  let times;
  let result;
  let shown = '';
  for (let last = 0; live();) {
    if (Date.now() - last > (record && now() < record.openFrom ? 6000 : 2500)) {
      last = Date.now();
      try {
        if (!info) await status(); else if (!record) await setClock();
        const next = await robot(`/round?n=${n}`);
        if (next.n !== n) throw new Error('The robot answered about another round.');
        if (!record) { const { freezeAt, closeAt, openFrom } = await getRound(vault, n); times = { freezeAt, closeAt, openFrom }; } // the vault's times, not the robot's
        record = { ...next, ...times };
      } catch (error) {
        if (error.told) { history.replaceState(null, '', location.pathname); return home(error.message); }
        if (!record) $('now').textContent = 'The robot does not answer. Still trying.';
      }
      if (!live()) return;
      if (record && !result) show(record);
    }
    if (record && now() < record.openFrom) {
      $('wait').hidden = false;
      host('Zzz… Wake me when the fuse is gone.', true);
      const voted = record.ballots.some((b) => b.nullifier === String(myNullifier(n) ?? ''));
      $('leave').hidden = $('copy').hidden = !voted;
      if (voted) $('steps').hidden = true;
      $('rope').style.width = `${Math.min(100, 100 * (record.openFrom - now()) / (record.openFrom - record.freezeAt))}%`;
      $('status').textContent = `${now() < record.closeAt ? 'All sealed.' : 'Voting is over.'} The key comes in ${clock(record.openFrom - now())}, at ${at(record.openFrom)}.`;
      document.title = `${clock(record.openFrom - now())} · Slow Fuse`;
    } else if (record) {
      $('wait').hidden = $('steps').hidden = true;
      host('No boom. Just every ballot, open.');
      document.title = 'Slow Fuse: cast a real ballot';
      const state = `${record.state} ${record.tx.claim} ${record.tx.refute} ${record.tx.settle} ${record.tx.burn}`;
      try {
        if (!result) { $('now').textContent = 'drand’s key is out. Opening every ballot.'; result = { ...await open(record), ballots: record.ballots }; }
        if (!live()) return;
        if (state !== shown) {
          const end = record.tx.settle && await getSettled(vault, n, record.tx.settle);
          record.ballots = result.ballots; // the ones that were checked
          if (!live()) return;
          show(record, result.options);
          finish(record, result, end);
          shown = state;
          $('now').textContent = `Round ${n}`;
        }
        if (record.state === 'lost' || (record.state !== 'running' && record.tx.settle)) { $('again').hidden = false; return; }
      } catch (error) { if (live()) $('now').textContent = `Not confirmed yet. ${error.message}`; await sleep(2); }
    }
    await sleep(calm ? 1 : 0.25);
  }
}

$('peek').onclick = async () => {
  $('peek').disabled = true;
  try {
    const { drandRound } = await getRound(vault, wanted() || (await getNewest(vault)).n);
    const newest = roundAt(now()) - 1;
    const early = await fetchSignature(drandRound).catch(() => null);
    $('reply').textContent = early ? 'The key is out now. The ballots open below.'
      : `No. They need drand’s key for round ${drandRound}, and drand is only at about ${newest}. That key does not exist yet.`;
  } catch { $('reply').textContent = 'The chain did not answer. Try again.'; } finally { $('peek').disabled = false; }
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Copy it from the address bar'; }
};
$('again').onclick = () => { history.replaceState(null, '', location.pathname); $('again').hidden = $('result').hidden = $('ballots').hidden = true; host('Again? My fuse is ready.'); home(); };

/** The first screen. */
async function home(message) {
  $('bring').hidden = true;
  const id = ++task;
  $('wait').hidden = $('steps').hidden = $('again').hidden = $('send').hidden = true;
  $('reply').textContent = '';
  $('copy').textContent = 'Copy the link to this round';
  for (let listed = false; id === task;) {
    try {
      await status();
      if (id !== task) return;
      const r = info.round;
      const wait = { idle: 'No round is running: your ballot starts one. Voting opens a minute later, and about four minutes after that every ballot opens by itself.',
        joining: `Round ${r?.n} takes seats for another ${clock(r?.freezeAt - now())}. Yours can be one of them.`,
        voting: `Round ${r?.n} is voting. ${mine() ? 'If your seat was there when it began, you can vote now. If not, you' : 'You'} are in the next one, in a few minutes.` }[info.phase]
        ?? `Round ${r.n} is being counted. Your ballot would be in the next one, in a few minutes.`;
      const text = info.open ? `${info.seats} seats so far. ${wait}` : `${info.reason} The demo and the recorded round always work.`;
      $('now').textContent = message ? `${message} ${text}` : text;
      $('pick').hidden = !info.open;
      const visitors = Math.max(0, info.seats - ours);
      $('hide').textContent = visitors ? `${ours} of the ${info.seats} seats are ours, ${visitors} ${visitors > 1 ? 'are' : 'is'} not. Whoever wonders which ballot is yours has to guess among all of them. We only have to guess among those that are not ours.`
        : `All ${info.seats} seats so far are ours. Others have to guess which ballot is yours. We would know.`;
      if (!listed) { listed = true; recent(); } // after the first answer, also when that one was late
    } catch {
      if (id !== task) return;
      $('pick').hidden = true;
      $('now').textContent = 'The robot does not answer right now. The demo and the recorded round always work.';
    }
    await sleep(info?.phase === 'idle' ? 20 : 5);
  }
}

async function recent() {
  const { rounds } = await robot('/recent').catch(() => ({ rounds: [] }));
  const running = info?.round && !['idle', 'joining'].includes(info.phase) && !rounds.some((r) => r.n === info.round.n) ? info.round.n : 0;
  if (!(rounds.length || running) || !$('steps').hidden || !$('result').hidden) return;
  $('past').hidden = false;
  $('rounds').replaceChildren(...rounds.map((r) => {
    const li = element('li');
    const a = element('a', `Round ${r.n}`);
    a.href = `#${r.n}`;
    li.append(a, `, ${new Date(r.openFrom * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}: ${r.ballots.length} ballot${r.ballots.length > 1 ? 's' : ''}${r.seats ? ` from ${r.seats} seats` : ''}, ${OPTIONS[r.option].toLowerCase()}`);
    return li;
  }));
  if (running) {
    const li = element('li'), a = element('a', `Round ${running}`);
    a.href = `#${running}`;
    li.append(a, info.phase === 'voting' ? ': voting now' : ': being counted');
    $('rounds').prepend(li);
  }
}

$('options').append(...OPTIONS.map((name, i) => {
  const b = element('button', name);
  b.type = 'button';
  b.append(element('small', HINTS[i]));
  b.onclick = () => vote(i);
  return b;
}));
const route = () => { const brought = /^#send=([\w=-]+)$/.exec(location.hash)?.[1]; return brought ? bring(brought) : wanted() ? watch(wanted()) : home(); };
addEventListener('hashchange', route);
route();

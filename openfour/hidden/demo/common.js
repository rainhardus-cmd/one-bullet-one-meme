// What the pages of /vote/ share.
import { keccak_256 } from '@noble/hashes/sha3';

export const OPTIONS = ['Keep it', 'Buy and burn', 'Pay holders', 'Community'];
const NODES = ['https://bsc-testnet-rpc.publicnode.com', 'https://bsc-prebsc-dataseed.bnbchain.org', 'https://bsc-testnet-dataseed.bnbchain.org'];
const SETTLED = '0xe1e7ef9222a888d0cfedc9080a55b9f4e539ad02b19f43d9dcd125d505a91928'; // Settled(uint256,uint8,uint256,bool)
const EXPLORER = 'https://testnet.bscscan.com';
export const $ = (id) => document.getElementById(id);
export const word = (v) => BigInt(v).toString(16).padStart(64, '0');
export const sleep = (s) => new Promise((done) => setTimeout(done, s * 1000));

export function element(tag, text, className) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
}
export function link(text, path) {
  const a = element('a', text);
  a.href = `${EXPLORER}/${path}`;
  return a;
}

async function rpc(method, params) {
  let failure;
  for (const node of NODES) {
    try {
      const answer = await fetch(node, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const { result } = await answer.json();
      if (!result || result === '0x') throw new Error('The chain gave no answer.');
      return result;
    } catch (error) { failure = error; }
  }
  throw failure;
}
const words = (hex) => hex.slice(2).match(/.{64}/g).map((w) => BigInt(`0x${w}`));

/** The words that a contract on BNB testnet answers to a call. */
export const ask = async (to, data) => words(await rpc('eth_call', [{ to, data }, 'latest']));
/** The result of round n in the vault's own receipt: the option, the amount, and whether it was paid. */
export async function getSettled(vault, n, tx) {
  const { status, logs } = await rpc('eth_getTransactionReceipt', [tx]);
  const log = Number(status) === 1 && logs.find((l) => l.address.toLowerCase() === vault.toLowerCase() && l.topics[0] === SETTLED && BigInt(l.topics[1]) === BigInt(n));
  if (!log) throw new Error('This receipt is not the result.');
  const [option, amount, done] = words(log.data);
  return { option: Number(option), amount, done: done === 1n };
}
/** A round as the vault has it. */
export async function getRound(vault, n) {
  const w = await ask(vault, `0x8f1327c0${word(n)}`);
  return { drandRound: Number(w[0]), freezeAt: Number(w[1]), closeAt: Number(w[2]), openFrom: Number(w[3]), quorum: Number(w[4]), settled: w[5] === 1n, lit: w[6] !== 0n };
}
const sel = (text) => `0x${Array.from(keccak_256(new TextEncoder().encode(text)).subarray(0, 4), (v) => v.toString(16).padStart(2, '0')).join('')}`;
const BALLOTS = sel('ballots(uint256)'), SEATS = sel('commitments()'), VOTE = sel('vote(uint256,uint256[4],uint8,uint256,(uint256[2],uint256[2][2],uint256[2]))'), COUNT = sel('roundCount()'), FROZEN = sel('frozen()'), ROOT = sel('root()');
/** The fingerprints of all ballots of round n, in order. */
export const getBallots = async (vault, n) => (await ask(vault, BALLOTS + word(n))).slice(2);
/** Every seat's commitment, 0 where a place is empty. */
export const getSeats = async (vault) => (await ask(vault, SEATS)).slice(2);
/** The newest round and whether it is voting right now, as the vault says. */
export const getNewest = async (vault) => { const [[n], [frozen]] = await Promise.all([ask(vault, COUNT), ask(vault, FROZEN)]); return { n: Number(n), frozen: frozen === 1n }; };
export const getRoot = async (vault) => (await ask(vault, ROOT))[0];
/** The chain's own clock. */
export const getTime = async () => Number((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp);
/** What a wallet has to send to the vault to cast this ballot. */
export const voteData = (n, { u, c, nullifier, proof }) => VOTE + [n, ...u, c, nullifier, ...proof.a, ...proof.b.flat(), ...proof.c].map(word).join('');
/** A sealed ballot as a piece of a link, and back. It holds only what the chain will show anyway. */
const SIZES = 15;
export const packBallot = (n, { u, c, nullifier, proof }) => btoa(String.fromCharCode(...[n, ...u, c, nullifier, ...proof.a, ...proof.b.flat(), ...proof.c].map(word).join('').match(/../g).map((h) => parseInt(h, 16))))
  .replaceAll('+', '-').replaceAll('/', '_');
export function unpackBallot(text) {
  const hex = Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const w = hex.match(/.{64}/g)?.map((h) => BigInt(`0x${h}`)) ?? [];
  if (hex.length !== SIZES * 64 || w[0] < 1n || w[0] > 1_000_000n || w[5] > 3n) throw new Error('This link is not complete.');
  return { n: Number(w[0]), u: w.slice(1, 5), c: Number(w[5]), nullifier: w[6], proof: w.slice(7) };
}
// Never ask a node whether the vault has one certain ballot: it would learn that the ballot is yours. Take all of them and look here.

/** The vault that the live vote uses, and how many of its first seats are ours: 32 to begin with, and two from tests of the page. */
export const LIVE = { ours: 34, chainId: 97, vault: '0x435057315A46d790e7b6485f93B50b4D7A5Ac888' };

/** One bar for each option. */
export function bars(counts, winner) {
  const all = counts.reduce((a, b) => a + b, 0);
  return counts.map((w, i) => {
    const bar = element('div', undefined, i === winner ? 'bar win' : 'bar');
    const line = element('i');
    line.style.width = `${all ? 100 * w / all : 0}%`;
    bar.append(element('span', OPTIONS[i]), line, element('span', String(w)));
    return bar;
  });
}

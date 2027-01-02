// What the pages of /vote/ share.
export const OPTIONS = ['Keep it', 'Buy and burn', 'Pay holders', 'Community'];
const NODES = ['https://bsc-testnet-rpc.publicnode.com', 'https://bsc-prebsc-dataseed.bnbchain.org', 'https://bsc-testnet-dataseed.bnbchain.org'];
const EXPLORER = 'https://testnet.bscscan.com';
export const $ = (id) => document.getElementById(id);
export const word = (v) => BigInt(v).toString(16).padStart(64, '0');
export const millions = (weight) => `${Number(BigInt(weight) / 10n ** 18n) / 1e6}M`;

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
export const getRound = (vault, n) => ask(vault, `0x8f1327c0${word(n)}`);
export const getVote = (vault, n, voter) => ask(vault, `0xd23254b4${word(n)}${word(voter)}`);

/** One bar for each option. */
export function bars(counts, winner) {
  const all = counts.reduce((a, b) => a + b);
  return counts.map((w, i) => {
    const bar = element('div', undefined, i === winner ? 'bar win' : 'bar');
    const line = element('i');
    line.style.width = `${all ? Number(100n * w / all) : 0}%`;
    bar.append(element('span', OPTIONS[i]), line, element('span', millions(w)));
    return bar;
  });
}

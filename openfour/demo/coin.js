import data from './royalties.json';

const RPC = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'];
const WBNB = 'bb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';
// getters of four.meme's three kinds of royalty token
const GET = {
  founder: '0x4d853ee5', quote: '0x999b93af', rateFounder: '0x6f0e5053', rateHolder: '0x6234b84f', rateBurn: '0x18a4acea', rateLiquidity: '0xeda528d4',
  feeFounder: '0xdc1b4652', quoteFounder: '0xd588529d', symbol: '0x95d89b41',
};
const $ = (id) => document.getElementById(id);
const bnb = (n) => n.toLocaleString('en', { maximumFractionDigits: n < 10 ? 2 : 0 });

function element(tag, text, className) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
}

async function rpc(method, params) {
  let failure;
  for (const node of RPC) {
    try {
      const answer = await fetch(node, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (!answer.ok) throw new Error('no answer');
      const { result, error } = await answer.json();
      if (error?.code === 3 || /revert/i.test(error?.message ?? '')) return '0x';
      if (typeof result !== 'string') throw new Error('no answer');
      return result;
    } catch (error) { failure = error; }
  }
  throw failure;
}
const number = (hex) => (hex.length === 66 ? BigInt(hex) : null);
function text(hex) {
  try {
    const bytes = Uint8Array.from(hex.slice(2).match(/../g), (h) => parseInt(h, 16));
    const length = Number(BigInt(`0x${hex.slice(66, 130)}`));
    return new TextDecoder().decode(bytes.slice(64, 64 + length)).slice(0, 24);
  } catch { return ''; }
}

async function look(address) {
  $('answer').hidden = true;
  $('status').textContent = 'Asking BNB Chain…';
  $('go').disabled = true;
  try {
    const names = Object.keys(GET);
    const v = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await rpc('eth_call', [{ to: address, data: GET[n] }, 'latest'])])));
    const share = number(v.rateFounder);
    if (share === null || number(v.founder) === null) {
      $('status').textContent = 'This is not a four.meme royalty token on BNB Chain. Most four.meme coins have no royalty.';
      return;
    }
    const founder = `0x${v.founder.slice(26)}`;
    const code = await rpc('eth_getCode', [founder, 'latest']);
    const wallet = code === '0x' || code.startsWith('0xef0100');
    const inBnb = v.quote.slice(26).toLowerCase() === WBNB;
    const paid = Number(number(v.quoteFounder) ?? number(v.feeFounder) ?? 0n) / 1e18;
    const box = $('answer');
    box.replaceChildren(element('h2', text(v.symbol) || 'This coin'));
    if (share === 0n) box.append(element('p', 'Nothing of this royalty goes to a founder address. Holders, burning or the pool get all of it.'));
    else {
      box.append(element('p', `${share}% of the royalty goes to one address, ${wallet ? 'an ordinary wallet' : 'a contract'}.`));
      box.append(element('p', inBnb ? `${bnb(paid)} BNB so far.` : 'This coin trades against another token, so the amount is not in BNB.', 'big'));
      box.append(element('p', wallet ? 'Whoever holds its key decides. The chain does not say what the money was used for.' : 'What happens to the money is up to that contract. It may have its own rules.'));
    }
    const a = element('a', 'See the address on BscScan');
    a.href = `https://bscscan.com/address/${founder}`;
    box.append(a);
    box.hidden = false;
    $('status').textContent = '';
  } catch {
    $('status').textContent = 'The public node did not answer. Try again in a moment.';
  } finally { $('go').disabled = false; }
}

$('facts').replaceChildren(...[
  [String(data.toWallet), `of ${data.withFounder} coins pay the founder's share to an ordinary wallet`],
  [`${bnb(data.paid)} BNB`, 'went to founder addresses so far'],
  [String(data.over10), 'coins paid their founder 10 BNB or more'],
].map(([n, t]) => { const li = element('li'); li.append(element('b', n), element('span', t)); return li; }));
$('asof').textContent = `Read from BNB Chain at block ${data.block.toLocaleString('en')}, ${new Date(data.time * 1000).toISOString().slice(0, 10)}.`;
$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const address = $('address').value.match(/0x[0-9a-fA-F]{40}/)?.[0];
  if (address) look(address);
  else $('status').textContent = 'Paste the coin\'s address: 0x and 40 letters or digits.';
});
$('example').addEventListener('click', () => { $('address').value = data.example; look(data.example); });

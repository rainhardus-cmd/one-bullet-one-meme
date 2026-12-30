// The trial page in Chromium with a FAKE wallet, on a LOCAL FORK of BNB testnet that starts 45 minutes in
// the past. Real on the fork: the engine, the VRF wrapper, the router and WBNB. Real from the network:
// reads of the chain and drand's signature. Mocked: the wallet and the clock. Nothing is sent to a real chain.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { JsonRpcProvider } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { CHAIN, RPC } from '../web/shared.js';
const { chromium } = createRequire(import.meta.url)('playwright');

const UPSTREAM = process.env.FORK_RPC || RPC;
export const PAGE = 'https://trial.test/';

export async function start(port, { dist = '../dist/', files = ['trial.html', 'trial.js'] } = {}) {
  const upstream = new JsonRpcProvider(UPSTREAM, CHAIN, { staticNetwork: true });
  const block = await upstream.getBlockNumber() - 6000;
  upstream.destroy();
  const anvil = spawn('anvil', ['--port', String(port), '--fork-url', UPSTREAM, '--fork-block-number', String(block),
    '--chain-id', String(CHAIN), '--mnemonic-random', '--silent'], { stdio: 'ignore' });
  process.on('exit', () => anvil.kill());
  const url = `http://127.0.0.1:${port}`;
  const chain = new JsonRpcProvider(url, CHAIN, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 100 });
  for (let i = 0; ; i++) {
    try { await chain.getBlockNumber(); break; } catch (err) { if (i > 200) throw err; await new Promise(r => setTimeout(r, 100)); }
  }
  const accounts = await chain.send('eth_accounts', []);
  const rpc = async body => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text();
  const call = async (method, params) => JSON.parse(await rpc(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })));
  const browser = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {});
  const errors = [];
  const warp = async time => { await chain.send('evm_setNextBlockTimestamp', [time]); await chain.send('evm_mine', []); };

  /** A browser with its own storage and one wallet account. `wallet` can be told to misbehave. */
  async function person(account) {
    const wallet = { refuse: false, replace: null, sent: 0, signed: 0 };
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
    await context.route(`${PAGE}**`, route => {
      const file = new URL(route.request().url()).pathname.slice(1) || files[0];
      if (!files.includes(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType: file.endsWith('js') ? 'text/javascript' : 'text/html', body: readFileSync(new URL(`${dist}${file}`, import.meta.url)) });
    });
    await context.route(`${RPC}/**`, async r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await rpc(r.request().postData()) }));
    await context.exposeFunction('walletCall', async (method, params = []) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: [account] };
      if (method.startsWith('wallet_')) return { result: null };
      if (method.startsWith('eth_signTypedData')) wallet.signed++;
      if (method === 'eth_sendTransaction') {
        if (wallet.refuse) { wallet.refuse = false; return { error: { code: 4001, message: 'User rejected' } }; }
        wallet.sent++;
        if (wallet.replace) { // "speed up" or "cancel": another transaction takes the same nonce before it is mined
          const how = wallet.replace; wallet.replace = null;
          await chain.send('evm_setAutomine', [false]);
          const nonce = await chain.send('eth_getTransactionCount', [account, 'pending']);
          const first = await call(method, [{ ...params[0], nonce, gasPrice: '0x3b9aca00' }]);
          setTimeout(async () => {
            const other = how === 'cancel' ? { from: account, to: account, value: '0x0' } : params[0];
            await call(method, [{ ...other, nonce, gasPrice: '0x77359400' }]);
            await chain.send('evm_setAutomine', [true]);
            await chain.send('evm_mine', []);
          }, 2500);
          return first;
        }
      }
      return call(method, params);
    });
    await context.addInitScript(() => { window.ethereum = { on() {}, async request({ method, params }) {
      const r = await window.walletCall(method, params); if (r.error) throw Object.assign(new Error(r.error.message), r.error); return r.result; } }; });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    const next = words => page.waitForFunction(w => document.getElementById('message').textContent.includes(w), words, { timeout: 20_000 })
      .catch(async err => { throw new Error(`waited for "${words}", page says "${await page.locator('#message').textContent()}"`, { cause: err }); });
    const press = label => page.getByRole('button', { name: label, exact: true }).click({ timeout: 20_000 });
    const open = async (link = PAGE) => { await page.goto('about:blank'); await page.goto(link); await next('Ready'); await press('Connect'); await next('Good.').catch(() => next('All done')); };
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('sealed-royalty-trial-97')));
    return { page, wallet, next, press, open, stored };
  }
  return { chain, url, accounts, warp, person, errors, async stop() { await browser.close(); chain.destroy(); anvil.kill(); } };
}

// Clicks through web/trial.html on a private chain that calls itself 97, with a MOCK random number.
// Needs Playwright with Chromium. Nothing leaves this machine except reads of public drand rounds.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { Contract, JsonRpcProvider, keccak256, toUtf8Bytes } from 'ethers';
import { KNOWN_WRAPPERS } from '../lib-js/index.js';
import { artifact } from './local.js';
const { chromium } = createRequire(import.meta.url)('playwright');

const NODE = 'http://127.0.0.1:8997';
const start = Math.floor(Date.now() / 1000) - 7200; // so the drand rounds are already public
const anvil = spawn('anvil', ['--port', '8997', '--chain-id', '97', '--timestamp', String(start), '--block-time', '1', '--silent'], { stdio: 'inherit' });
const files = { '/': ['trial.html', 'text/html'], '/trial.js': ['trial.js', 'text/javascript'] };
const server = createServer((q, s) => {
  const f = files[q.url];
  if (!f) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': f[1] }); s.end(readFileSync(new URL(`../dist/${f[0]}`, import.meta.url)));
}).listen(8998, '127.0.0.1');
let browser;
process.on('exit', () => anvil.kill());
try {
  const chain = new JsonRpcProvider(NODE, 97, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 100 });
  for (let i = 0; i < 60; i++) { try { await chain.getBlockNumber(); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const mock = artifact('MockVRFWrapper');
  await chain.send('anvil_setCode', [KNOWN_WRAPPERS[97], mock.deployedBytecode.object]);
  await chain.send('anvil_setStorageAt', [KNOWN_WRAPPERS[97], '0x0', `0x${'1'.padStart(64, '0')}`]); // nextId
  const [account] = await chain.send('eth_accounts', []);
  const rpc = async body => (await fetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text();
  browser = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' } } : {});
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.route('https://bsc-testnet-rpc.publicnode.com/**', async r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await rpc(r.request().postData()) }));
  let refuse = false, sent = 0;
  await page.exposeFunction('walletCall', async (method, params) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: [account] };
    if (method.startsWith('wallet_')) return { result: null };
    if (method === 'eth_sendTransaction') { if (refuse) { refuse = false; return { error: { code: 4001, message: 'User rejected' } }; } sent++; }
    return JSON.parse(await rpc(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] })));
  });
  await page.addInitScript(() => { window.ethereum = { on() {}, async request({ method, params }) {
    const r = await window.walletCall(method, params); if (r.error) throw Object.assign(new Error(r.error.message), r.error); return r.result; } }; });
  const press = async label => { await page.getByRole('button', { name: label, exact: true }).click({ timeout: 20_000 }); };
  const next = async words => page.waitForFunction(w => document.getElementById('message').textContent.includes(w), words, { timeout: 40_000 });
  await page.goto('http://127.0.0.1:8998/');
  await next('Ready');
  await press('Connect'); await next('Next: open a match'); // the live contracts are the default
  await press('Deploy my own copy instead'); await next('Step 2 now deploys');
  refuse = true; await press('Deploy engine'); await next('You cancelled it');
  await press('Deploy engine'); await next('Next: put the duel rules');
  await page.reload(); await next('Ready'); await press('Connect'); await next('Next: put the duel rules'); // continues after a reload
  await press('Deploy rules'); await next('Next: open a match');
  await press('Open match'); await next('Next: send the sealed picks');
  await press('Seal and send'); await next('Next: ask for the random');
  assert.ok(await page.getByRole('button', { name: 'Draw', exact: true }).isDisabled(), 'no draw before the picks close');
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('seal-draw-trial-97')));
  const s = await state();
  const warp = async t => { await chain.send('evm_setNextBlockTimestamp', [t]); await chain.send('evm_mine', []); await page.evaluate(() => 0); };
  await warp(s.closeAt + 5);
  await press('Draw'); await next('wait for the seals');
  const wrapper = new Contract(KNOWN_WRAPPERS[97], mock.abi, await chain.getSigner(1));
  await (await wrapper.fulfill(1, BigInt(keccak256(toUtf8Bytes('mock-random'))))).wait();
  await warp(s.opensAt + 10);
  await next('it checks out');
  await press('Refund'); await next('All done');
  const end = await state();
  // a second match that nobody draws: close it, take the money back; also a cancelled wallet transaction
  await press('Start another match'); await next('Ready'); await press('Connect'); await next('Next: open a match');
  await press('Open match'); await next('Next: send the sealed picks');
  await page.evaluate(() => { const k = 'seal-draw-trial-97', s = JSON.parse(localStorage.getItem(k)); s.sealTx = '0x' + '1'.repeat(64); s.sealTxFrom = { from: s.openTxFrom.from, nonce: 0 }; localStorage.setItem(k, JSON.stringify(s)); });
  await page.reload(); await next('Ready'); await press('Connect'); await next('Next: send');
  await press('Seal and send'); await next('sped up or cancelled');
  await press('Seal and send'); await next('Next: ask for the random');
  await warp((await state()).drawBy + 5);
  await press('Close this match'); await next('Next: take back');
  assert.ok((await page.locator('#result').innerText()).includes('Void'));
  await press('Refund'); await next('All done');
  assert.equal((await state()).verdict, 'VOID');
  assert.equal(end.verdict, 'OK');
  assert.equal(end.report.rounds.length, 3);
  assert.ok(end.report.rounds.every(r => r.envelopes.length === 12));
  assert.equal(sent, 10);
  assert.deepEqual(errors, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  console.log('TRIAL PAGE PASSED');
} finally { await browser?.close(); server.close(); anvil.kill(); }

// What goes wrong: a transaction sped up or cancelled in the wallet, a missed voting time, and a round
// finished from the command line without the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Wallet, parseEther, toQuantity } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { PAGE, start } from './harness.js';

const script = name => new URL(`../${name}`, import.meta.url).pathname;

test('speed up, cancel, a missed vote, and finishing without the page', { timeout: 180_000 }, async () => {
  const began = Date.now();
  const world = await start(8993);
  try {
    const [founder] = world.accounts;
    const me = await world.person(founder);
    const record = async () => JSON.parse(await me.page.locator('#record').inputValue());

    await me.open();
    me.wallet.replace = 'speed up';
    await me.press('Set up'); await me.next('Sent. Waiting');
    await me.page.goto('about:blank'); // closed before the replacement is mined
    await new Promise(r => setTimeout(r, 3500));
    await me.open(PAGE);
    assert.equal((await me.stored()).setupTx, undefined);
    await me.press('Set up'); await me.next('Next: start the round'); // found again by its address
    assert.equal(me.wallet.sent, 1, 'no second setup');
    await me.press('Start round'); await me.next('Next: approve');
    me.wallet.replace = 'cancel';
    await me.press('Approve'); await me.next('sped up or cancelled');
    await me.press('Approve'); await me.next('Next: vote');

    // the voting time passes
    await world.warp((await record()).round.closeAt + 5);
    await me.open(PAGE);
    assert.match(await me.page.locator('#times').innerText(), /Voting closed without a vote/);
    assert.ok(await me.page.getByRole('button', { name: 'Settle', exact: true }).isDisabled());
    await me.press('Start over with a new trial'); await me.next('Ready');
    assert.equal((await me.stored()).earlier.length, 1);

    // a second trial, finished by someone with a key and no page
    await me.press('Connect'); await me.next('Next: set up');
    await me.press('Set up'); await me.next('Next: start');
    await me.press('Start round'); await me.next('Next: approve');
    await me.press('Approve'); await me.next('Next: vote');
    await me.press('Sign and vote'); await me.next('Next: open');
    const { setupTx } = await me.stored();
    const round = (await record()).round;
    const helper = Wallet.createRandom();
    await world.chain.send('anvil_setBalance', [helper.address, toQuantity(parseEther('1'))]);
    const run = (name, ...args) => execFileSync('node', [script(name), ...args], { env: { ...process.env, RPC: world.url, PRIVATE_KEY: helper.privateKey }, encoding: 'utf8' });
    await world.warp(round.openFrom + 5);
    assert.match(run('finish.js', setupTx), /^opened\nnothing more to do yet/);
    await world.warp(round.openUntil + 5);
    assert.equal(run('finish.js', setupTx), 'settled\n');
    assert.match(run('check.js', setupTx), /verdict: OK/);
    await me.open(PAGE);
    await me.press('Unlock'); await me.next('All done');
    assert.deepEqual(world.errors, []);
    console.log(`${(Date.now() - began) / 1000} s`);
  } finally { await world.stop(); }
});

// The whole page in Chromium on a local fork of BNB testnet (see ../../trial/test/harness.js), then the checker on the same round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { JsonRpcProvider } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { PAGE, start } from '../../trial/test/harness.js';
import { AMOUNTS, POT, setupOf, stateOf } from '../web/shared.js';

const files = { dist: '../../crowd/dist/', files: ['crowd.html', 'crowd.js'] };
const says = (page, words) => page.waitForFunction(w => document.getElementById('message').textContent.includes(w), words, { timeout: 45_000 })
  .catch(async err => { throw new Error(`waited for "${words}", page says "${await page.locator('#message').textContent()}"`, { cause: err }); });
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('slow-fuse-crowd-97') ?? '{}'));

test('one confirmation, six votes, two cheaters, one count', { timeout: 200_000 }, async () => {
  const world = await start(8995, files);
  try {
    const [founder, passerBy] = world.accounts;
    const { page, wallet } = await world.person(founder);
    await page.goto(PAGE); await says(page, 'Ready');
    wallet.refuse = true;
    await page.click('#go'); await says(page, 'You cancelled it');
    assert.equal((await stored(page)).tx, undefined);
    const before = await world.chain.getBalance(founder);
    await page.click('#go');
    await says(page, 'nobody can read them yet');
    assert.equal(wallet.sent, 1, 'the wallet of the person signs once');
    assert.equal(wallet.signed, 0);

    const { tx, keys } = await stored(page);
    assert.equal(keys.length, 6);
    const setup = await setupOf(world.chain, tx);
    let state = await stateOf(world.chain, setup);
    assert.deepEqual(state.voters.map(v => v.locked), AMOUNTS);
    assert.ok(!(await page.locator('#voters').innerText()).includes('Pay the community'), 'no choice is shown while the envelopes are sealed');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/crowd-1.png`, fullPage: true });

    // somebody else follows by the link and has nothing to press
    const other = (await world.person(passerBy)).page;
    await other.goto(`${PAGE}#round=${tx}`); await says(other, 'nobody can read them yet');
    assert.ok(await other.locator('#go').isHidden());

    await world.warp(state.openFrom + 5);
    await page.reload();
    await says(page, 'All honest votes are open');
    state = await stateOf(world.chain, setup);
    assert.deepEqual(state.voters.map(v => v.opened), [true, true, true, true, false, false]);
    assert.deepEqual(state.weight, [AMOUNTS[1], AMOUNTS[3], 0n, AMOUNTS[0] + AMOUNTS[2]]);
    const text = await page.locator('#voters').innerText();
    assert.match(text, /Copycat[\s\S]*sealed for another voter or round/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/crowd-2.png`, fullPage: true });

    await world.warp(state.openUntil + 5);
    await says(page, 'This round is finished');
    assert.match(await page.locator('#result h2').innerText(), /^Everything matches\. 0\.01 tBNB went to the community address\./);
    assert.ok(!(await page.locator('#checks').innerText()).includes('✗'));
    state = await stateOf(world.chain, setup);
    assert.deepEqual(state.voters.map(v => v.locked > 0n), [false, false, false, false, true, true]);
    const cost = before - await world.chain.getBalance(founder);
    assert.ok(cost > 0n && cost < POT, `the pot and most gas money come back; the round cost ${cost}`);
    console.log(`cost of the round: ${Number(cost) / 1e18} tBNB`);
    assert.equal(wallet.sent, 1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/crowd-3.png`, fullPage: true });

    const cli = spawnSync('node', [new URL('../check.js', import.meta.url).pathname, tx], { env: { ...process.env, RPC: world.url }, encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    console.log(cli.stdout);
    await page.click('#again'); await says(page, 'Ready');
    assert.deepEqual((await stored(page)).earlier, [tx]);
    assert.deepEqual(world.errors, []);
  } finally { await world.stop(); }
});

test('a transaction replaced in the wallet is found, a cancelled one can be sent again', { timeout: 120_000 }, async () => {
  const world = await start(8996, files);
  try {
    const { page, wallet } = await world.person(world.accounts[0]);
    await page.goto(PAGE); await says(page, 'Ready');
    wallet.replace = 'cancel';
    await page.click('#go'); await says(page, 'cancelled or refused');
    await page.waitForSelector('#go:not([disabled])');
    wallet.replace = 'speed';
    await page.click('#go');
    await says(page, 'nobody can read them yet');
    assert.deepEqual(world.errors, []);
  } finally { await world.stop(); }
});

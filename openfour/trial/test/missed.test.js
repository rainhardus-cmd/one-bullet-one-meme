// The vote is cast but nobody opens it in time: the pot is kept, the tokens stay locked, and both the page
// and the check say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PAGE, start } from './harness.js';

test('a vote that nobody opens', { timeout: 180_000 }, async () => {
  const began = Date.now();
  const world = await start(8995);
  try {
    const me = await world.person(world.accounts[0]);
    await me.open();
    for (const [button, next] of [['Set up', 'Next: start'], ['Start round', 'Next: approve'], ['Approve', 'Next: vote'], ['Sign and vote', 'Next: open']]) {
      await me.press(button); await me.next(next);
    }
    const { setupTx } = await me.stored();
    const { openUntil } = JSON.parse(await me.page.locator('#record').inputValue()).round;
    await world.warp(openUntil + 5);
    await me.open(PAGE);
    assert.match(await me.page.locator('#times').innerText(), /not opened in time/);
    await me.press('Settle'); await me.next('Good.');
    await me.page.waitForSelector('#result h2');
    assert.match(await me.page.locator('#result h2').innerText(), /Settled without a payment/);
    assert.ok(await me.page.getByRole('button', { name: 'Unlock', exact: true }).isDisabled());
    assert.match(await me.page.locator('#steps').innerText(), /stay locked until/);
    assert.equal(me.wallet.sent, 5);
    assert.throws(() => execFileSync('node', [new URL('../check.js', import.meta.url).pathname, setupTx], { env: { ...process.env, RPC: world.url }, stdio: 'pipe' }),
      e => e.status === 1 && /verdict: NOT PAID/.test(e.stdout.toString()));
    assert.deepEqual(world.errors, []);
    console.log(`${(Date.now() - began) / 1000} s`);
  } finally { await world.stop(); }
});

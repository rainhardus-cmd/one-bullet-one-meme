// The whole way through, with the page closed during the wait and a second person opening the envelope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatEther, parseEther } from '../../../engine/node_modules/ethers/lib.esm/index.js';
import { PAGE, start } from './harness.js';
import { checkContracts } from '../web/shared.js';

test('set up, vote, leave, come back, open, settle, unlock, check', { timeout: 180_000 }, async () => {
  const began = Date.now();
  const world = await start(8991);
  try {
    const [founder, second, passerBy] = world.accounts;
    const me = await world.person(founder);
    const other = await world.person(passerBy);
    const balance = a => world.chain.getBalance(a);
    const [founderBefore, communityBefore] = [await balance(founder), await balance(second)];

    await me.open();
    await me.page.locator('#community').fill(second);
    me.wallet.refuse = true;
    await me.press('Set up'); await me.next('You cancelled it');
    await me.press('Set up'); await me.next('Next: start the round');
    await me.press('Start round'); await me.next('Next: approve');
    await me.press('Approve'); await me.next('Next: vote');
    me.wallet.refuse = true;
    await me.press('Sign and vote'); await me.next('You cancelled it');
    await me.press('Sign and vote'); await me.next('Next: open the envelope');
    assert.equal(me.wallet.signed, 1, 'a cancelled transaction does not ask for the signature again');
    assert.ok(await me.page.getByRole('button', { name: 'Open', exact: true }).isDisabled(), 'sealed until round R');
    const times = await me.page.locator('#times').innerText();
    assert.match(times, /Voting closes .* Open between .* Settle from/);
    const link = await me.page.locator('#times a').getAttribute('href');
    assert.match(link, /#setup=0x[0-9a-f]{64}$/);

    // close the page, come back during the wait
    await me.page.goto('about:blank');
    await me.open(PAGE);
    assert.ok(await me.page.getByRole('button', { name: 'Open', exact: true }).isDisabled());
    assert.equal(me.wallet.signed, 1);

    // someone else, with only the link, opens the envelope
    const { closeAt, openFrom, openUntil } = JSON.parse(await me.page.locator('#record').inputValue()).round;
    assert.equal(openFrom - closeAt >= 900, true);
    await world.warp(openFrom + 5);
    await other.open(link);
    await other.press('Open'); await other.next('Next: settle');
    assert.ok(await other.page.getByRole('button', { name: 'Settle', exact: true }).isDisabled(), 'not before the opening time ends');

    await world.warp(openUntil + 5);
    await me.open(PAGE);
    await me.press('Settle'); await me.next('Next: take your tokens back');
    await me.press('Unlock'); await me.next('All done');
    await me.page.waitForSelector('#result h2');
    assert.match(await me.page.locator('#result h2').innerText(), /Everything matches\. 0\.01 tBNB/);
    const record = JSON.parse(await me.page.locator('#record').inputValue());
    assert.equal(record.verdict, 'OK');
    assert.equal(record.round.openedOption, 'community');
    assert.deepEqual(Object.keys(record.links).sort(), ['approve', 'open', 'settle', 'setup', 'start', 'unlock', 'vote']);
    assert.equal(await balance(second) - communityBefore, parseEther('0.01'));
    assert.equal(me.wallet.sent, 6); // setup, start, approve, vote, settle, unlock; the other person sent open
    assert.equal(other.wallet.sent, 1);
    assert.deepEqual(world.errors, []);
    assert.ok(await me.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    if (process.env.SHOT) await me.page.screenshot({ path: process.env.SHOT, fullPage: true });

    // the read-only script agrees, from the record file and the chain
    const file = join(mkdtempSync(join(tmpdir(), 'trial-')), 'record.json');
    writeFileSync(file, JSON.stringify(record));
    const out = execFileSync('node', [new URL('../check.js', import.meta.url).pathname, file], { env: { ...process.env, RPC: world.url }, encoding: 'utf8' });
    assert.match(out, /verdict: OK/);
    assert.doesNotMatch(out, /MISMATCH/);
    writeFileSync(file, JSON.stringify({ ...record, community: passerBy }));
    assert.throws(() => execFileSync('node', [new URL('../check.js', import.meta.url).pathname, file], { env: { ...process.env, RPC: world.url }, stdio: 'pipe' }),
      e => e.status === 1 && /MISMATCH the record file/.test(e.stdout.toString()));
    // and it does notice: the same vault presented with another community address
    const compiled = JSON.parse(readFileSync(new URL('../../out/SealedRoyalty.sol/SealedRoyalty.json', import.meta.url)));
    const helper = JSON.parse(readFileSync(new URL('../out/TrialSetup.sol/TrialSetup.json', import.meta.url)));
    const artifact = { bytecode: compiled.bytecode.object, deployedBytecode: compiled.deployedBytecode.object,
      immutableReferences: compiled.deployedBytecode.immutableReferences, setupBytecode: helper.bytecode.object };
    const checks = await checkContracts(world.chain, { ...record, community: passerBy }, artifact); // the setup sent another address
    assert.deepEqual(checks.map(c => c.ok), [false, true, true, true, false]);

    // gas and value actually used, for the report
    let gas = 0n;
    for (const hash of Object.values(record.transactions)) {
      const r = await world.chain.getTransactionReceipt(hash);
      gas += r.gasUsed;
      console.log(Object.keys(record.transactions).find(k => record.transactions[k] === hash), Number(r.gasUsed));
    }
    const value = (await world.chain.getTransaction(record.transactions.start)).value + parseEther('0.01');
    console.log(`gas ${gas}, sent as value ${formatEther(value)} tBNB, founder balance fell ${formatEther(founderBefore - await balance(founder))}`);
    console.log(`${(Date.now() - began) / 1000} s`);
  } finally { await world.stop(); }
});

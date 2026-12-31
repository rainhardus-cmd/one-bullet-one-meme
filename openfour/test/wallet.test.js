// The wallet that the live page makes for a guest, against ethers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface, Transaction, Wallet, hexlify } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { ballotTransactions, newWallet, signTransaction } from '../lib/wallet.js';

test('signs the same transactions as ethers', async () => {
  for (let i = 0; i < 60; i++) {
    const wallet = newWallet();
    const other = new Wallet(hexlify(wallet.key));
    assert.equal(other.address.toLowerCase(), wallet.address);
    const t = { chainId: 97, nonce: i % 4 * 70, gasPrice: 100_000_000n + BigInt(i), to: Wallet.createRandom().address, value: i % 3 ? 0n : 4n * 10n ** 14n, data: `0x${'ab'.repeat(i * 7)}` };
    const raw = await other.signTransaction({ ...t, type: 0, gasLimit: 21_000 + i * 9000 });
    assert.deepEqual(signTransaction(wallet, { ...t, gas: 21_000 + i * 9000 }), { raw, hash: Transaction.from(raw).hash });
  }
});

test('a guest signs four things and nothing else', () => {
  const [vault, token, robot] = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}`);
  const wallet = newWallet();
  const abi = new Interface(['function approve(address,uint256)', 'function vote(uint256[4],uint8,uint256)', 'function unlock()', 'function transfer(address,uint256)']);
  const signed = ballotTransactions(wallet, { u: [1n, 2n, 3n, 4n], c: 2 }, { chainId: 97, vault, token, robot, weight: '100', gasPrice: 10n ** 8n }).map(({ raw }) => Transaction.from(raw));
  assert.deepEqual(signed.map((t) => [t.nonce, t.to, t.value, abi.parseTransaction(t).name, abi.parseTransaction(t).args.toArray(true)]), [
    [0, token, 0n, 'approve', [vault, 100n]],
    [1, vault, 4n * 10n ** 14n, 'vote', [[1n, 2n, 3n, 4n], 2n, 100n]],
    [2, vault, 0n, 'unlock', []],
    [3, token, 0n, 'transfer', [robot, 100n]],
  ]);
  assert.ok(signed.every((t) => t.from.toLowerCase() === wallet.address && t.chainId === 97n));
});

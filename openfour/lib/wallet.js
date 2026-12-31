// A throwaway wallet for one ballot on BNB testnet, made in the browser: a key, and its signed transactions.
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';

const toHex = (bytes) => Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.replace(/^0x/, '').match(/../g) ?? [], (h) => parseInt(h, 16));
const join = (parts) => Uint8Array.from(parts.flatMap((p) => Array.from(p)));
const word = (v) => BigInt(v).toString(16).padStart(64, '0');

function number(v) {
  const s = BigInt(v).toString(16);
  return s === '0' ? new Uint8Array() : fromHex(s.length % 2 ? `0${s}` : s);
}
const head = (base, n) => {
  if (n < 56) return [base + n];
  const size = number(n);
  return [base + 55 + size.length, ...size];
};
function rlp(item) {
  if (Array.isArray(item)) { const body = join(item.map(rlp)); return join([head(0xc0, body.length), body]); }
  return item.length === 1 && item[0] < 0x80 ? item : join([head(0x80, item.length), item]);
}

export function newWallet(key = secp256k1.utils.randomPrivateKey()) {
  const address = `0x${toHex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12))}`;
  return { key, address };
}

/** A signed legacy transaction (EIP-155), and its hash. */
export function signTransaction({ key }, { chainId, nonce, gasPrice, gas, to, value = 0, data = '0x' }) {
  const fields = [number(nonce), number(gasPrice), number(gas), fromHex(to), number(value), fromHex(data)];
  const hash = keccak_256(rlp([...fields, number(chainId), number(0), number(0)]));
  const { r, s, recovery } = secp256k1.sign(hash, key);
  const raw = rlp([...fields, number(BigInt(chainId) * 2n + 35n + BigInt(recovery)), number(r), number(s)]);
  return { raw: `0x${toHex(raw)}`, hash: `0x${toHex(keccak_256(raw))}` };
}

/** Everything a guest signs for one ballot: approve, vote, unlock, and the way back of the lent tokens. */
export function ballotTransactions(wallet, ballot, { chainId, vault, token, robot, weight, gasPrice }) {
  const tx = (nonce, to, gas, data, value) => signTransaction(wallet, { chainId, nonce, gasPrice, gas, to, data, value });
  return [
    tx(0, token, 60_000, `0x095ea7b3${word(vault)}${word(weight)}`), // approve
    tx(1, vault, 1_000_000, `0x32dec383${ballot.u.map(word).join('')}${word(ballot.c)}${word(weight)}`, 400_000_000_000_000n), // vote
    tx(2, vault, 1_500_000, '0xa69df4b5'), // unlock
    tx(3, token, 1_000_000, `0xa9059cbb${word(robot)}${word(weight)}`), // transfer
  ];
}

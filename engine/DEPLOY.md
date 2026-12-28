# Trial on BNB testnet (chain 97)

The first trial is recorded in [`testnet/`](testnet/README.md). Every transaction below is signed by a person with a test wallet. Never use a wallet that holds real funds, and never put a private key in a file.

## With a browser wallet
`npm run build` writes `dist/trial.html` and `dist/trial.js`. The page walks a person through all of it with MetaMask: the engine and rules (the live ones, or their own copy), one match of three rounds with 36 sealed picks of 12 simulated fans, the draw, the check and the refund. The same page is live at <https://rainhardus-cmd.github.io/one-bullet-one-meme/testnet/>. It holds no wallet key and refuses every chain but 97. `npm run test:page` clicks through it on a private chain (needs Playwright).

The rest of this file does the same from a terminal, with one round.

## Before
1. `npm ci && forge build && npm test`
2. Make a test wallet and store it encrypted: `cast wallet new`, then `cast wallet import deployer --interactive`.
3. Get about **0.02 tBNB** from the BNB testnet faucet.
4. `export RPC=https://bsc-testnet-rpc.publicnode.com` (or any chain 97 RPC that serves old logs with `eth_getLogs`; `bsc-testnet.bnbchain.org` does not).
5. Read-only rehearsal: `npm run test:fork`.

## Transactions a person signs

| # | What | Gas (measured locally) | tBNB at 0.1 gwei |
| --- | --- | --- | --- |
| 1 | Deploy `SealDrawEngine` | about 2.14M | 0.0002 |
| 2 | Deploy `DuelRules` | about 1.07M | 0.0001 |
| 3 | `openMatch` (one round) | about 0.2M, plus 0.0012 VRF budget | 0.0012, mostly returned |
| 4 | `submit` (6 test envelopes) | about 0.3M | 0.00003 |
| 5 | `draw` (after close, within 10 minutes) | about 0.12M | 0.00001; the VRF fee of about 0.000033 comes from the budget |
| 6 | `refund` (after the answer) | under 0.1M | 0.00001 |

The VRF answer is sent by Chainlink, not by you. If the testnet gas price is higher, costs grow in proportion; 0.02 tBNB leaves room for several tries.

```sh
# 1 and 2
forge create src/SealDrawEngine.sol:SealDrawEngine --rpc-url $RPC --account deployer --broadcast \
  --constructor-args 0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94
forge create src/rules/DuelRules.sol:DuelRules --rpc-url $RPC --account deployer --broadcast
export ENGINE=0x... RULES=0x...

# 3: prints the cast send line; run it. Envelopes close 15 minutes later.
node scripts/testnet-match.js open $RPC $ENGINE $RULES

# 4: the first match is round 1. Prints the cast send line with the envelopes; run it.
node scripts/testnet-match.js envelopes $RPC $ENGINE 1

# 5: after the close time printed in step 3, within 10 minutes (the result appears 12 minutes after close). Set price and limit yourself:
#    an automatic gas estimate does not include the price-dependent VRF fee and comes out too low.
cast send $ENGINE "draw(uint256)" 1 --gas-limit 500000 --gas-price 1gwei --rpc-url $RPC --account deployer

# check (after the VRF answer and drand round R)
node bin/verify.js 97 $ENGINE 1 --rpc $RPC --rules $RULES

# 6
cast send $ENGINE "refund(uint256)" 1 --rpc-url $RPC --account deployer
```

If step 5 is missed, or the answer does not arrive in time, the round has no result: send `voidRound(uint256)` with 1 (once `drawDeadline` or `answerDeadline` has passed), then `refund`, and open a new match. The match in step 3 uses a gas price cap of 3 gwei.

The Chainlink wrapper address was checked read-only on 2026-12-28 (`typeAndVersion` = `VRFV2PlusWrapper 1.0.0`). Check it again in Chainlink's documentation before deploying. After deploying, verify the source on the block explorer.

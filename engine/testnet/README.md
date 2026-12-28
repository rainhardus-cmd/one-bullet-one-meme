# On BNB testnet (chain 97)

Unaudited trial contracts, put there on 2026-12-28. Test money only.

| | Address | Source |
| --- | --- | --- |
| `SealDrawEngine` | [`0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2`](https://testnet.bscscan.com/address/0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2) | [exact match on Sourcify](https://repo.sourcify.dev/97/0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2) |
| `DuelRules` | [`0x6B929286a6CeE05aBDc5f2feC71386d8452400f6`](https://testnet.bscscan.com/address/0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) | [exact match on Sourcify](https://repo.sourcify.dev/97/0x6B929286a6CeE05aBDc5f2feC71386d8452400f6) |

**Match 1**: three rounds, 36 sealed picks of 12 fans simulated by the page, one Chainlink VRF number for all three. The number arrived 9 seconds after it was asked for. Result: right wins, 64 HP to 35.

| Step | Transaction |
| --- | --- |
| Match opened | `0x0b186aed259bb83135808fb9f13e04cbdaf1ecd59549e322394a1a59d7bfc7f7` |
| Picks sealed | `0x50a4fe7c0f8a6137117084b05949f55322430c936080d42825e5f7a4585aa7b7` |
| Number asked for | `0x11dc55489f4e5975a833cf23f90a4f11cfdd3164b5edb52643f6adc63cda3d6e` |
| Number received | `0x7ba1ff502b3e699aac18a48f36c704b56f6108bea2287c82e7409e32c199a505` |

**[Check it in your browser](https://rainhardus-cmd.github.io/one-bullet-one-meme/check/?chainId=97&engine=0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2&matchId=1&rules=0x6B929286a6CeE05aBDc5f2feC71386d8452400f6)**: no wallet, nothing to install. Or compare it with the published result from a terminal:

```sh
npm ci
node bin/verify.js 97 0xd6DC95e444ddCC2750cAdF3e8B2Ca55e962C45a2 3 --rpc https://bsc-testnet-rpc.publicnode.com --rules 0x6B929286a6CeE05aBDc5f2feC71386d8452400f6 --claim testnet/match-1.json
```

The RPC must serve old logs. `bsc-testnet.bnbchain.org` does not.

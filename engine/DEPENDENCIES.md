# Dependencies

Exact versions are pinned in `package.json` and `package-lock.json`. All licenses allow use in an MIT project.

| Package | Version | License | Used for |
| --- | --- | --- | --- |
| tlock-js | 0.9.0 | Apache-2.0 OR MIT | time-lock encryption (its IBE functions) |
| drand-client (via tlock-js) | 1.2.5 | Apache-2.0 OR MIT | pulled in by tlock-js, not called |
| @noble/curves, @noble/hashes | 1.9.8, 1.8.x | MIT | BLS12-381, beacon check |
| @noble/curves, @noble/hashes (via ethers) | 1.2.0, 1.3.2 | MIT | signatures, hashing |
| @stablelib/* (via tlock-js) | 1.0.1 | MIT | pulled in by tlock-js |
| ethers | 6.18.0 | MIT | chain reads, signing |
| ws, aes-js, tslib, @adraffy/ens-normalize, @types/node, undici-types | see lock file | MIT (tslib: 0BSD) | pulled in by ethers |
| buffer, base64-js, ieee754 | 6.0.3 | MIT, MIT, BSD-3-Clause | Node buffers in the browser build |
| esbuild (build only) | 0.25.10 | MIT | browser build |
| forge-std (tests only) | 1.9.7 | Apache-2.0 OR MIT | Foundry tests |

Tools: Foundry 1.7.1, solc 0.8.30 (EVM target shanghai, optimizer 200 runs, via IR), Node 20.19 or newer.

The browser build keeps third-party notices in `dist/seal-draw.js.LEGAL.txt`.

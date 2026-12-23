# Third-Party Notices

This repository contains only the source code of BSC Multi-Wallet Manager. The packages below are not included in it. They are downloaded from the npm registry when you install the app, each under its own license.

## Packages used by the app

| Package | License |
| --- | --- |
| [@fastify/static](https://github.com/fastify/fastify-static) | MIT |
| [@noble/curves](https://github.com/paulmillr/noble-curves) | MIT |
| [@tanstack/react-query](https://github.com/TanStack/query) | MIT |
| [fastify](https://github.com/fastify/fastify) | MIT |
| [lucide-react](https://github.com/lucide-icons/lucide) | ISC |
| [react, react-dom](https://github.com/facebook/react) | MIT |
| [viem](https://github.com/wevm/viem) | MIT |
| [zod](https://github.com/colinhacks/zod) | MIT |

### Included in the web version

| Package | License |
| --- | --- |
| [@noble/ciphers](https://github.com/paulmillr/noble-ciphers), [@noble/hashes](https://github.com/paulmillr/noble-hashes) | MIT |
| [@sqlite.org/sqlite-wasm](https://github.com/sqlite/sqlite-wasm) | Apache-2.0, SQLite itself is in the public domain |
| [base64-js](https://github.com/beatgammit/base64-js), [buffer](https://github.com/feross/buffer) | MIT |
| [ieee754](https://github.com/feross/ieee754) | BSD-3-Clause |

## Packages used only for development and tests

| Package | License |
| --- | --- |
| [@foundry-rs/anvil](https://github.com/foundry-rs/foundry) | MIT OR Apache-2.0 |
| [@tailwindcss/vite, tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT |
| [@types/node, @types/react, @types/react-dom](https://github.com/DefinitelyTyped/DefinitelyTyped) | MIT |
| [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react), [vite](https://github.com/vitejs/vite) | MIT |
| [eslint](https://github.com/eslint/eslint), [eslint-plugin-react-hooks](https://github.com/facebook/react), [typescript-eslint](https://github.com/typescript-eslint/typescript-eslint) | MIT |
| [solc](https://github.com/ethereum/solc-js) | MIT (the package contains the Solidity compiler, which is GPL-3.0) |
| [typescript](https://github.com/microsoft/TypeScript) | Apache-2.0 |
| [vitest](https://github.com/vitest-dev/vitest) | MIT |

`package-lock.json` lists every indirect dependency with its exact version. They use the licenses MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, BlueOak-1.0.0, 0BSD, MPL-2.0 (`lightningcss`, build only) and CC-BY-4.0 (`caniuse-lite`, build only).

The test contract `MiniMulticall3` in `test/contracts/TestTokens.sol` implements a small part of the interface of [Multicall3](https://github.com/mds1/multicall) (MIT).

## Data sources

The app can read data from these services. Their own terms apply, and some of them limit commercial or heavy use.

- Token balances of a wallet: [Ethplorer / Binplorer](https://ethplorer.io), Binance Web3, [Moralis](https://moralis.com), [Ankr](https://www.ankr.com), [NodeReal](https://nodereal.io)
- Token list: [PancakeSwap](https://tokens.pancakeswap.finance)
- Prices: [DefiLlama](https://defillama.com), [DexScreener](https://dexscreener.com)

## Reference

The project [wallet-manager-evm-sol](https://github.com/Marchkkkk/wallet-manager-evm-sol) (MIT) was studied for ideas and risks. No source code was copied from it.

All product names and trademarks belong to their owners.

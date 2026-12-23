# Networks, RPC setup and finding tokens

Vietnamese version: [docs/vi/rpc-and-tokens.md](vi/rpc-and-tokens.md).

## Choosing a network

Click a network in the **Network** panel on the **Dashboard**. Everything else in the app then shows this network: balances, tokens, the Master Gas Wallet balance, gas settings and new batches. The network cannot be changed while a batch is running.

Your wallets are the same on every network. When you open a network for the first time, the app reads the balances of all wallets there.

### Adding a network

1. Click **Add network** on the Dashboard.
2. **Web version only:** allow networks of your own. The page then reloads. It may contact any https address from now on, instead of a fixed list of servers. You can turn this off in Settings.
3. Search for the network by name, coin or chain ID, or paste an **RPC URL** and click **Check**. The app reads the chain ID and the gas price, and finds out how fees are charged.
4. Compare the name, the coin symbol and the block explorer with the official website of the network, then click **Add and use this network**.

| Message | Meaning |
| --- | --- |
| This RPC serves …, which is already in the list | Choose that network on the Dashboard. To use this RPC for it, enter it in Settings |
| Chain ID … is not in the list of public networks | A private or very new network, or an RPC that is not what it claims to be. Go on only if you know it |
| This network calculates its fees in a way the app cannot predict | The network is not supported, for example Mantle and ZKsync Era |
| Could not connect to this RPC | The RPC is down, or it does not accept requests from web pages (web version) |

Try one wallet with a small amount first. Fees were compared with real transactions on the built-in networks and on about 20 others, not on every network in the list.

**Remove this network** on the Dashboard deletes only the entry in the app. Your assets and the history stay. A network with an unfinished batch cannot be removed.

### Test networks

The Windows app also has **BNB Smart Chain Testnet** and **Ethereum Sepolia**. Get free test coins from an official faucet. The web version has no test networks, but you can add one yourself.

## RPC

An RPC is the gateway for reading from and sending to a network. The app comes with 2 to 4 public RPCs for every built-in network, and switches to another one when one fails. With a few dozen wallets you do not need to set up anything.

Add your own RPC when you manage hundreds of wallets or often hit rate limits:

1. Sign up with a provider that supports the network and get an `https://…` URL.
2. Select the network on the Dashboard, go to **Settings → Network and RPC** and enter one URL per line, 10 at most.
3. Save. The app checks the chain ID and refuses RPCs of other networks.

In the web version, the field appears after you allow networks and RPCs of your own.

Your own RPCs are used first. URLs are not shown again after saving because they often contain an API key. Without an encrypted vault, your own RPCs and API keys are gone when the app closes.

| Setting | Default | Note |
| --- | --- | --- |
| Limit per RPC | 15 requests/second | Lower it if you hit rate limits, raise it if your paid plan allows more |
| RPC timeout | 12,000 milliseconds | |
| Fall back to public RPCs when your own RPCs fail | On | Turn it off to show your wallet addresses to one provider only |
| Parallel wallets | 3 | Keep 3 to 5 with public RPCs |
| Confirmation blocks | 2 to 5, depending on the network | Raise it when you move large amounts |

## Finding tokens in wallets

The **Token portfolio** page lists every token in your wallets, including tokens without a price. On BNB Smart Chain and Ethereum this needs no API key.

To look at one wallet: choose **By wallet** and paste the wallet address into the search box.

The blockchain has no ready-made list of "which tokens this wallet holds", so the app combines several sources:

| Source | Needs an API key | What it finds |
| --- | --- | --- |
| Binplorer (BNB Smart Chain), Ethplorer (Ethereum) | No | Every token of the wallet, up to 100 tokens per wallet |
| Binance Web3 (BNB Smart Chain, not in the web version) | No | Tokens with a price, no limit on the number |
| PancakeSwap, Uniswap or CoinGecko list | No | Tokens on the list of that network |
| Default list | No | 2 to 9 well-known tokens per built-in network, such as USDT, USDC and WETH |
| Tokens added by you | No | Any token contract you paste |
| Your own API key | Yes | Every token, faster. See the next table |

| Network | Free full list | With your own API key |
| --- | --- | --- |
| BNB Smart Chain | Yes | Binplorer, Moralis, Ankr, NodeReal |
| Ethereum | Yes | Ethplorer (same key as Binplorer), Moralis, Ankr |
| Base, Arbitrum One, OP Mainnet, Polygon, Avalanche, Linea, Gnosis | No, token list only | Moralis, Ankr |
| Scroll | No, token list only | Ankr |
| opBNB, Celo, Sonic | No, token list only | None |
| Networks you add | No, add tokens by contract address | None |

These sources only tell the app *which contracts to check*. Balances are always read again directly from the blockchain.

### Limits of the free sources

Binplorer and Ethplorer offer a shared public key with a quota of 20 wallets per minute, 100 per hour, 1,000 per day and 3,000 per week. The app keeps to this pace by itself:

- **More than 20 wallets:** the scan pauses partway. Tokens appear wallet by wallet.
- **More than 100 wallets:** the app stops and tells you how many wallets are left. Click **Scan tokens** again after the time shown, and it continues with the wallets not checked yet.
- **Wallets with 100 tokens or more:** the portfolio page says the list may be incomplete.

To remove these limits, get a free API key at [ethplorer.io](https://ethplorer.io) and enter it in **Settings → Find tokens in wallets → Binplorer**. According to their documentation, your own key allows 10 requests per second and up to 1,000 tokens per wallet.

If you do not want to send wallet addresses to these providers, turn off **List every token through external data sources** in the same section. The app then sees only tokens on the built-in lists and tokens you add yourself.

> The free sources were tried with real data. The part that uses your own API key was tested only with simulated responses. After entering a key, click **Scan tokens** and check for warnings.

### Refresh and scan

- **Refresh balances:** reads the known tokens again. Fast.
- **Scan tokens:** looks for more tokens, then reads balances. Slower. Runs by itself when you import new wallets.
- **Automatic refresh:** Settings → Automatic balance refresh. Off by default.

### Unknown tokens

On Polygon and Celo, the coin of the network also has a token contract. The app does not accept it as a token, because moving it would also move the coins needed for the fee. Transfer the coin itself instead.

Tokens whose name contains a link or a reward offer are marked with a warning. You can hide them. Do not open the link and do not try to transfer them.

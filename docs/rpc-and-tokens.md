# RPC setup and finding tokens

Vietnamese version: [docs/vi/rpc-and-tokens.md](vi/rpc-and-tokens.md).

## RPC

An RPC is the gateway for reading from and sending to BSC. The app comes with 5 public RPCs for Mainnet and 2 for Testnet, and switches to another one when one fails. With a few dozen wallets you do not need to set up anything.

Add your own RPC when you manage hundreds of wallets or often hit rate limits:

1. Sign up with a provider that supports BSC and get an `https://…` URL.
2. Go to **Settings → Network and RPC → Your own RPCs** and enter one URL per line, 10 at most.
3. Save. The app checks the chain ID and refuses RPCs of other networks.

Your own RPCs are used first. URLs are not shown again after saving because they often contain an API key. Without an encrypted vault, your own RPCs and API keys are gone when the app closes.

| Setting | Default | Note |
| --- | --- | --- |
| Limit per RPC | 15 requests/second | Lower it if you hit rate limits, raise it if your paid plan allows more |
| RPC timeout | 12,000 milliseconds | |
| Fall back to public RPCs when your own RPCs fail | On | Turn it off to show your wallet addresses to one provider only |
| Parallel wallets | 3 | Keep 3 to 5 with public RPCs |
| Confirmation blocks | 3 | Raise it when you move large amounts |

### Testnet

The web version has no Testnet. In the Windows app, choose **BNB Smart Chain Testnet** under Blockchain network. Get free tBNB from the official BNB Chain faucet. The portfolio, balances and history of each network are separate.

## Finding tokens in wallets

The **Token portfolio** page lists every token in your wallets, like the Assets section on BscScan, including tokens without a price. No API key is needed.

To look at one wallet: choose **By wallet** and paste the wallet address into the search box.

The blockchain has no ready-made list of "which tokens this wallet holds", so the app combines several sources:

| Source | Needs an API key | What it finds |
| --- | --- | --- |
| Binplorer | No | Every token of the wallet, up to 100 tokens per wallet |
| Binance Web3 (not in the web version) | No | Tokens with a price, no limit on the number |
| PancakeSwap list | No | Tokens on that list, a few hundred |
| Default list | No | USDT, USDC, BUSD, FDUSD, DAI, WBNB, BTCB, ETH, CAKE |
| Tokens added by you | No | Any BEP-20 contract you paste |
| Binplorer, Moralis, Ankr, NodeReal with your own API key | Yes | Every token, faster |

These sources only tell the app *which contracts to check*. Balances are always read again directly from the blockchain. The sources are used on Mainnet only.

### Limits of the free sources

Binplorer offers a shared public key with a quota of 20 wallets per minute, 100 per hour, 1,000 per day and 3,000 per week. The app keeps to this pace by itself:

- **More than 20 wallets:** the scan pauses partway. Tokens appear wallet by wallet.
- **More than 100 wallets:** the app stops and tells you how many wallets are left. Click **Scan tokens** again after the time shown, and it continues with the wallets not checked yet.
- **Wallets with 100 tokens or more:** the portfolio page says the list may be incomplete.

To remove these limits, get a free API key at [ethplorer.io](https://ethplorer.io) and enter it in **Settings → Find tokens in wallets → Binplorer**. According to their documentation, your own key allows 10 requests per second and up to 1,000 tokens per wallet.

If you do not want to send wallet addresses to these providers, turn off **List every token through external data sources** in the same section. The app then sees only tokens on the built-in lists and tokens you add yourself.

> The free sources were tried with real BSC data. The part that uses your own API key was tested only with simulated responses. After entering a key, click **Scan tokens** and check for warnings.

### Refresh and scan

- **Refresh balances:** reads the known tokens again. Fast.
- **Scan tokens:** looks for more tokens, then reads balances. Slower. Runs by itself when you import new wallets.
- **Automatic refresh:** Settings → Automatic balance refresh. Off by default.

### Unknown tokens

Tokens whose name contains a link or a reward offer are marked with a warning. You can hide them. Do not open the link and do not try to transfer them.

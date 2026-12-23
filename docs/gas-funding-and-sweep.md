# Gas funding and sweep

Vietnamese version: [docs/vi/gas-funding-and-sweep.md](vi/gas-funding-and-sweep.md).

Transferring a token costs a fee in the coin of the network: BNB on BNB Smart Chain, ETH on Ethereum, Base or Arbitrum One, POL on Polygon. If a source wallet has none, the **Master Gas Wallet** funds exactly what is missing, then gets the leftover back.

```text
Master Gas Wallet ──coins──▶ Source wallet ──token──▶ Destination wallet
        ▲                          │
        └───── leftover coins ─────┘
```

## Setting the Master Gas Wallet

1. Go to **Gas Manager → Set Master Gas Wallet**, then enter a private key or choose an imported wallet.
2. Send coins to the address of the Master Gas Wallet, **on every network you use**. The address is the same everywhere, but the balances are separate. Send only what you need, and do not use a wallet that holds large assets.
3. Check that the status says **Master Gas Wallet is ready**.

## Formula

```text
coins needed  = (token transfer gas + sweep gas) × gas price + layer 1 fees + buffer
coins to fund = max(0, coins needed − coins already in the wallet)
```

The token transfer gas is requested from the network for **each wallet**, plus the gas limit buffer. The gas price comes from the network, is multiplied by your factor and never goes above your limit. All calculations use whole wei, so there are no rounding errors.

Example with USDT on BNB Smart Chain, estimated gas 46,803, network gas price 0.05 gwei, default settings:

| Step | Result |
| --- | --- |
| Transfer gas + 20% buffer | 56,164 |
| Plus sweep gas 21,000 | 77,164 |
| Gas price 0.05 × 110% | 0.055 gwei |
| Fee | 0.00000424 BNB |
| Plus 15% buffer | **0.00000488 BNB** |

A wallet that already has 0.000002 BNB is funded only 0.00000288 BNB more. A wallet that has enough is not funded.

## Differences between networks

| Networks | What is different |
| --- | --- |
| BNB Smart Chain, Ethereum, Polygon, Avalanche, Linea, Gnosis, Celo, Sonic | The fee is gas × gas price. A sweep leaves exactly 0 |
| Base, OP Mainnet, opBNB, Scroll | The network adds a fee for storing the transaction on layer 1. A contract of the network predicts it, and the app adds a margin of 30%. The part that was not needed stays in the wallet |
| Arbitrum One | The gas of a plain transfer changes with every block. The app asks the network and adds at least 20%. The part that was not needed stays in the wallet |
| Networks you add | The app finds out which of these rules applies |

What stays in a wallet is usually worth much less than a cent. The Dashboard says when the selected network works this way.

**Wallets that were never used.** Sending coins to a new wallet used to cost 21,000 gas everywhere. New rules of Ethereum raise this. On Ethereum Sepolia, where they are active, it cost about 204,600 gas in December 2026. The app asks the network about each wallet it funds, so the preview shows the right fee before and after such a change.

## Sweep

After the token transfer, all the remaining coins minus the sending fee go back to the Master Gas Wallet.

- **This includes coins the source wallet already held.** To keep them, turn off "Sweep leftover … back to the Master Gas Wallet automatically" for that batch.
- If the remaining amount is less than the sending fee, it stays in the wallet and is reported.
- If the token transfer fails, the funded coins **stay in the source wallet** by default, so a Retry does not need funding again. Turn on "Sweep even when the token transfer fails" if you want it otherwise.

To collect coins without transferring a token: **Gas Manager → Sweep … from source wallets**, then select wallets, preview and confirm.

## When the Master Gas Wallet is short of coins

The preview shows how many wallets cannot be funded. You can:

- continue with the eligible wallets;
- go back and select fewer wallets;
- add coins and create a new preview;
- cancel.

The Master Gas Wallet is never used below the **minimum to keep**.

## Settings

Every network has its own settings. This table shows the defaults of BNB Smart Chain.

| Setting | Default | When to change it |
| --- | --- | --- |
| Minimum kept in Master Gas Wallet | 0.001 BNB | Up to you |
| Coin buffer | 15% | Raise it when gas prices move a lot |
| Gas limit buffer | 20% | Raise it if a token often runs out of gas |
| Gas price vs. network | 110% | Raise it for faster confirmation |
| Minimum gas price | 0.05 gwei | Lower it if the network reduces its minimum fee |
| Maximum gas price | 5 gwei | Above this, the app stops and does not send |

For a network you add, the maximum gas price is 20 times the price at that moment, and at least 1 gwei. Change it if the network gets busier.

The buffer is not lost: it returns to the Master Gas Wallet in the sweep. The real cost is only the network fee of at most three transactions per wallet.

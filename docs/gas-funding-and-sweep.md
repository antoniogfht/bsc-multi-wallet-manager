# Gas funding and BNB sweep

Vietnamese version: [docs/vi/gas-funding-and-sweep.md](vi/gas-funding-and-sweep.md).

Transferring a BEP-20 token costs a fee in BNB. If a source wallet has no BNB, the **Master Gas Wallet** funds exactly what is missing, then gets the leftover back.

```text
Master Gas Wallet ──BNB──▶ Source wallet ──token──▶ Destination wallet
        ▲                        │
        └───── leftover BNB ─────┘
```

## Setting the Master Gas Wallet

1. Go to **Gas Manager → Set Master Gas Wallet**, then enter a private key or choose an imported wallet.
2. Send BNB to the address of the Master Gas Wallet. Send only what you need, and do not use a wallet that holds large assets.
3. Check that the status says **Master Gas Wallet is ready**.

## Formula

```text
BNB needed  = (token transfer gas + sweep gas) × gas price + buffer
BNB to fund = max(0, BNB needed − BNB already in the wallet)
```

The token transfer gas is requested from the network for **each wallet**, plus the gas limit buffer. The gas price comes from the network, is multiplied by your factor and never goes above your limit. All calculations use whole wei, so there are no rounding errors.

Example with USDT, estimated gas 46,803, network gas price 0.05 gwei, default settings:

| Step | Result |
| --- | --- |
| Transfer gas + 20% buffer | 56,164 |
| Plus sweep gas 21,000 | 77,164 |
| Gas price 0.05 × 110% | 0.055 gwei |
| Fee | 0.00000424 BNB |
| Plus 15% buffer | **0.00000488 BNB** |

A wallet that already has 0.000002 BNB is funded only 0.00000288 BNB more. A wallet that has enough is not funded.

## Sweep

After the token transfer, all the remaining BNB minus the sending fee goes back to the Master Gas Wallet, leaving the source wallet with **exactly 0 BNB**.

- **This includes BNB the source wallet already held.** To keep it, turn off "Sweep leftover BNB back to the Master Gas Wallet automatically" for that batch.
- If the remaining BNB is less than the sending fee, it stays in the wallet and is reported.
- If the token transfer fails, the funded BNB **stays in the source wallet** by default, so a Retry does not need funding again. Turn on "Sweep even when the token transfer fails" if you want it otherwise.

To collect BNB without transferring a token: **Gas Manager → Sweep BNB from source wallets**, then select wallets, preview and confirm.

## When the Master Gas Wallet is short of BNB

The preview shows how many wallets cannot be funded. You can:

- continue with the eligible wallets;
- go back and select fewer wallets;
- add BNB and create a new preview;
- cancel.

The Master Gas Wallet is never used below the **minimum BNB to keep**.

## Settings

| Setting | Default | When to change it |
| --- | --- | --- |
| Minimum BNB kept in Master Gas Wallet | 0.001 BNB | Up to you |
| BNB buffer | 15% | Raise it when gas prices move a lot |
| Gas limit buffer | 20% | Raise it if a token often runs out of gas |
| Gas price vs. network | 110% | Raise it for faster confirmation |
| Minimum gas price | 0.05 gwei | Lower it if BSC reduces its minimum fee |
| Maximum gas price | 5 gwei | Above this, the app stops and does not send |

The buffer is not lost: it returns to the Master Gas Wallet in the sweep. The real cost is only the network fee of at most three transactions per wallet.

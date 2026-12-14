# Batch transfer

Vietnamese version: [docs/vi/batch-transfer.md](vi/batch-transfer.md).

Page **Batch transfer**: collect BNB or one BEP-20 token from many source wallets into one destination wallet.

## Steps

1. **Choose BNB or a token** held by your wallets, or paste a contract address and click **Use**.
2. **Select the source wallets.** The list shows only wallets that hold that asset.
3. **Enter the destination wallet** and choose a transfer mode.
4. **Check the Gas section** (token transfers only): automatic BNB funding and automatic sweep. See [Gas funding and BNB sweep](gas-funding-and-sweep.md).
5. **Review the preview:** each wallet, the amount, the fee, the BNB to fund, and why some wallets are skipped.
6. Click **Continue**, then type the last 6 characters of the destination to confirm.

Nothing is sent to the blockchain before step 6. The preview expires after 15 minutes because balances and gas prices change.

## Transfer modes

| Mode | Result |
| --- | --- |
| Full balance | Transfers all of the token in each wallet |
| Fixed amount | Every wallet transfers the same amount. Wallets without enough are skipped |
| Only wallets above a minimum | Transfers all of the token from wallets whose balance is **above** the minimum |

The app reads the balance again right before sending. When a full balance is transferred, the amount is the balance at that moment.

## Collecting BNB

Choose **BNB** in the first box, or click the transfer button on the BNB row in Token portfolio. For example, 10 wallets with BNB can be collected into 1 destination in a single batch.

- Each wallet pays its own fee in BNB. The Master Gas Wallet is not needed, and there is no gas funding or sweep.
- **Full balance:** the destination receives the balance minus the gas fee, and the source wallet ends at exactly 0. If the destination is a smart contract, a little may be left in the source wallet.
- **Fixed amount:** the gas fee comes on top. Wallets that cannot cover both are skipped.
- Wallets with less BNB than the gas fee are skipped, and the preview shows the reason.
- **The Master Gas Wallet is not selected by default,** because after a full transfer it has no BNB left to fund gas. Tick it yourself if you want to include it.

This is different from **Sweep BNB** in Gas Manager: that one only sends to the Master Gas Wallet, while here you choose any destination.

## Status of each wallet

| Status | Meaning | What to do |
| --- | --- | --- |
| Waiting, Processing | In the queue or running | Wait |
| Completed | Every step is done | Nothing |
| Failed | A step failed, the reason is shown below it | Read the reason, click **Retry** |
| Pending | Sent, not confirmed by the network yet | Wait. The app keeps tracking in the background |
| Skipped | Nothing to transfer | Nothing |
| Cancelled | Stopped by Cancel | The reason says whether the token has left |
| Needs checking | The result could not be determined | Open the wallet on BscScan, check it, and only then click **I have checked** |

## Cancel, Retry, Resume

- **Cancel** stops before the next step. Transactions already sent cannot be taken back, and the app tracks them until the result is known.
- **Retry** runs the failed wallets again. Steps that succeeded are not repeated: a token that was transferred is not transferred twice.
- **Resume** is for batches marked "Interrupted" by a wallet lock, an app shutdown or a power cut. The app checks the blockchain first, then does only what is left. It never continues by itself until you click.

In a temporary session (no encrypted vault), import the source wallets and the Master Gas Wallet again before you click Resume.

## Common errors

| Reason | What to do |
| --- | --- |
| The contract reverted the transaction | The token blocks transfers or is paused, or the wallet is blocked. A retry usually fails again and costs gas |
| Not enough BNB for gas | Turn on automatic BNB funding, or add BNB to the wallet |
| The Master Gas Wallet does not have enough BNB to fund gas for this wallet | Add BNB to the Master Gas Wallet, or select fewer wallets |
| The BNB just funded was moved out of the wallet immediately | The key of that wallet has very likely leaked. Stop using the wallet |
| RPC rate limit exceeded | Lower the number of parallel wallets, or add your own RPC |
